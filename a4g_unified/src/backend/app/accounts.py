"""Account migration, human verification and same-origin password sessions."""

import base64
import hashlib
import hmac
import io
import os
import re
import secrets
import sqlite3
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from PIL import Image, ImageDraw, ImageFont
from pydantic import BaseModel, ConfigDict, Field
from . import storage as store

DEMO = {"demo", "admin", "reviewer"}
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
COOKIE = "agent_unified_session"
PHONE = re.compile(r"1[3-9][0-9]{9}")
EMAIL = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+"
)
router = APIRouter(prefix="/api/auth")


def public_origin():
    origin = os.getenv("A4G_PUBLIC_ORIGIN", "").rstrip("/")
    if origin:
        parsed = urlsplit(origin)
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.path
            or parsed.query
            or parsed.fragment
        ):
            raise RuntimeError("A4G_PUBLIC_ORIGIN 需要填写完整 HTTPS 站点源")
    return origin


def local_demo(request):
    if public_origin() or os.getenv("A4G_DISABLE_DEMO") == "1":
        return False
    if any(
        k in request.headers
        for k in (
            "forwarded",
            "x-forwarded-for",
            "x-forwarded-host",
            "x-forwarded-proto",
        )
    ):
        return False
    return bool(
        request.client
        and (
            (request.url.hostname in LOOPBACK and request.client.host in LOOPBACK)
            or (
                request.url.hostname == "testserver"
                and request.client.host == "testclient"
            )
        )
    )


def normalize(text):
    text = text.strip()
    phone = re.sub(r"[\s-]", "", text).removeprefix("+86")
    if PHONE.fullmatch(phone):
        return "phone", phone
    international = re.sub(r"[\s()-]", "", text).replace("-", "")
    if not international.startswith("+86") and re.fullmatch(
        r"\+[1-9][0-9]{7,14}", international
    ):
        return "phone", international
    if len(text) <= 254 and EMAIL.fullmatch(text):
        local = text.split("@")[0]
        if len(local) <= 64 and not (
            local.startswith(".") or local.endswith(".") or ".." in local
        ):
            return "email", text.lower()
    raise HTTPException(422, "请输入有效邮箱或手机号，境外号码请带国际区号")


def init():
    public_origin()
    with store.db() as con:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS account_identifiers(kind TEXT,value TEXT,user_id TEXT REFERENCES users(id),PRIMARY KEY(kind,value));
        CREATE TABLE IF NOT EXISTS account_secrets(name TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS auth_challenges(id TEXT PRIMARY KEY,proof TEXT NOT NULL,expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS auth_limits(bucket TEXT PRIMARY KEY,hits INTEGER NOT NULL,expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS oauth_flows(state TEXT PRIMARY KEY,binding TEXT NOT NULL,provider TEXT NOT NULL,
          client_id TEXT NOT NULL,nonce TEXT NOT NULL,verifier TEXT NOT NULL,link_session TEXT,expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS oauth_identities(provider TEXT,client_id TEXT,subject TEXT,user_id TEXT REFERENCES users(id),
          PRIMARY KEY(provider,client_id,subject),UNIQUE(provider,client_id,user_id));
        """)
        con.execute(
            "INSERT OR IGNORE INTO account_secrets VALUES('captcha',?)",
            (secrets.token_hex(32),),
        )
        for row in con.execute(
            "SELECT id,username FROM users WHERE id NOT IN (SELECT user_id FROM account_identifiers)"
        ):
            try:
                kind, value = normalize(row["username"])
            except HTTPException:
                continue
            con.execute(
                "INSERT OR IGNORE INTO account_identifiers VALUES(?,?,?)",
                (kind, value, row["id"]),
            )


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def session_digest(request):
    return digest(request.cookies.get(COOKIE, ""))


def session_user(token_digest):
    return store.one(
        "SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token=? AND s.expires>?",
        (token_digest, time.time()),
    )


def actor(request: Request):
    user = session_user(session_digest(request))
    if not user or (user["username"] in DEMO and not local_demo(request)):
        raise HTTPException(401, "请先登录，或登录已过期")
    return user


def public_user(user):
    name = user["username"]
    if PHONE.fullmatch(name):
        name = name[:3] + "****" + name[-4:]
    elif name.startswith("+"):
        name = "+" + name[1:3] + "****" + name[-3:]
    elif "@" in name:
        local, domain = name.split("@", 1)
        name = local[:1] + "***@" + domain
    return dict(id=user["id"], role=user["role"], username=name)


def create_session(user_id, request, response, previous=None):
    token = secrets.token_urlsafe(32)
    with store.db() as con:
        con.execute(
            "DELETE FROM sessions WHERE token IN (?,?) OR expires<=?",
            (session_digest(request), previous, time.time()),
        )
        con.execute(
            "INSERT INTO sessions VALUES(?,?,?)",
            (digest(token), user_id, time.time() + 43200),
        )
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        secure=bool(public_origin()) or request.url.scheme == "https",
        samesite="lax",
        max_age=43200,
    )


def throttle(request, action, maximum):
    key = digest(action + ":" + (request.client.host if request.client else "unknown"))
    now = time.time()
    with store.db() as con:
        con.execute("BEGIN IMMEDIATE")
        con.execute("DELETE FROM auth_limits WHERE expires<=?", (now,))
        con.execute(
            "INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1",
            (key, now + 60),
        )
        count = con.execute(
            "SELECT hits FROM auth_limits WHERE bucket=?", (key,)
        ).fetchone()[0]
    if count > maximum:
        raise HTTPException(
            429, "尝试过于频繁，请稍后再试", headers={"Retry-After": "60"}
        )


def new_code():
    return "".join(secrets.choice("23456789ACDEFGHJKLMNPQRTUVWXY") for _ in range(6))


def proof(key, challenge, code):
    return hmac.new(
        bytes.fromhex(key),
        (challenge + ":" + code.strip().upper()).encode(),
        hashlib.sha256,
    ).hexdigest()


@router.get("/challenge")
def challenge(request: Request):
    throttle(request, "challenge", 40)
    code, cid = new_code(), secrets.token_urlsafe(24)
    image = Image.new("RGB", (194, 56), "#f6f4fe")
    draw = ImageDraw.Draw(image)
    rng = secrets.SystemRandom()
    for _ in range(12):
        draw.line(
            [(rng.randrange(194), rng.randrange(56)) for _ in range(2)],
            fill="#c8c2dc",
            width=1,
        )
    font = ImageFont.load_default(size=31)
    for i, letter in enumerate(code):
        draw.text(
            (9 + i * 29, rng.randint(2, 10)),
            letter,
            font=font,
            fill=rng.choice(["#32214d", "#403755", "#382d62"]),
        )
    out = io.BytesIO()
    image.save(out, format="PNG")
    with store.db() as con:
        key = con.execute(
            "SELECT value FROM account_secrets WHERE name='captcha'"
        ).fetchone()[0]
        con.execute("DELETE FROM auth_challenges WHERE expires<=?", (time.time(),))
        con.execute(
            "INSERT INTO auth_challenges VALUES(?,?,?)",
            (cid, proof(key, cid, code), time.time() + 180),
        )
    return {
        "id": cid,
        "image": "data:image/png;base64," + base64.b64encode(out.getvalue()).decode(),
        "expires_in": 180,
    }


class Human(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_id: str = Field(default="", max_length=128)
    challenge_answer: str = Field(default="", max_length=16)


def verify_human(body):
    with store.db() as con:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute(
            "SELECT * FROM auth_challenges WHERE id=?", (body.challenge_id,)
        ).fetchone()
        con.execute("DELETE FROM auth_challenges WHERE id=?", (body.challenge_id,))
        key = con.execute(
            "SELECT value FROM account_secrets WHERE name='captcha'"
        ).fetchone()[0]
    if (
        not row
        or row["expires"] <= time.time()
        or not hmac.compare_digest(
            row["proof"], proof(key, body.challenge_id, body.challenge_answer)
        )
    ):
        raise HTTPException(400, "图形验证码错误或已过期，请刷新后重试")


class Credentials(Human):
    identifier: str | None = Field(default=None, min_length=1, max_length=254)
    email: str | None = Field(default=None, min_length=1, max_length=254)
    phone: str | None = Field(default=None, min_length=1, max_length=32)
    username: str | None = Field(default=None, min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=200)

    def identifier_value(self):
        fields = [
            v
            for v in (self.identifier, self.email, self.phone, self.username)
            if v is not None
        ]
        if len(fields) != 1:
            raise HTTPException(422, "请填写一个登录账号")
        return fields[0].strip()


@router.post("/register", status_code=201)
def register(body: Credentials, request: Request):
    throttle(request, "register", 10)
    kind, value = normalize(body.identifier_value())
    if len(body.password) < 15:
        raise HTTPException(422, "注册密码至少需要 15 个字符，可使用多个词组成的口令")
    verify_human(body)
    owner, encoded = store.uid("usr"), store.password_hash(body.password)
    try:
        with store.db() as con:
            con.execute(
                "INSERT INTO users VALUES(?,?,?,'user')", (owner, value, encoded)
            )
            con.execute(
                "INSERT INTO account_identifiers VALUES(?,?,?)", (kind, value, owner)
            )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "该登录账号已被使用，请登录或改用其他账号")
    return {"ok": True}


@router.post("/login")
def login(body: Credentials, request: Request, response: Response):
    value = body.identifier_value()
    throttle(request, "login", 40 if local_demo(request) else 15)
    teaching = value in DEMO and local_demo(request) and body.username == value
    if teaching:
        user = store.one("SELECT * FROM users WHERE username=?", (value,))
    else:
        verify_human(body)
        kind, value = normalize(value)
        user = store.one(
            "SELECT u.* FROM users u JOIN account_identifiers a ON a.user_id=u.id WHERE a.kind=? AND a.value=?",
            (kind, value),
        )
    encoded = (
        user["password"]
        if user and user["password"]
        else "scrypt-v2:" + "00" * 16 + ":" + "00" * 64
    )
    if (
        not store.password_verify(body.password, encoded)
        or not user
        or not user["password"]
    ):
        raise HTTPException(401, "账号或密码错误")
    if not encoded.startswith("scrypt-v2:"):
        store.execute(
            "UPDATE users SET password=? WHERE id=? AND password=?",
            (store.password_hash(body.password), user["id"], encoded),
        )
    create_session(user["id"], request, response)
    return public_user(user)


@router.post("/logout")
def logout(request: Request, response: Response):
    store.execute("DELETE FROM sessions WHERE token=?", (session_digest(request),))
    response.delete_cookie(COOKIE)
    return {"ok": True}


@router.get("/me")
def me(request: Request):
    return public_user(actor(request))
