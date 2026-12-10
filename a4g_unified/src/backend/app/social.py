"""Provider authorization-code flows. Bind one redirect to one browser, app and account."""

import base64
import hashlib
import os
import secrets
import sqlite3
import time
from urllib.parse import parse_qs, urlencode
import httpx
import jwt
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from . import accounts as auth, storage as store

router = APIRouter(prefix="/api/auth")
PROVIDERS = {
    "google": (
        "Google",
        "https://accounts.google.com/o/oauth2/v2/auth",
        "https://oauth2.googleapis.com/token",
        "https://www.googleapis.com/oauth2/v3/certs",
        ["https://accounts.google.com", "accounts.google.com"],
    ),
    "apple": (
        "Apple",
        "https://appleid.apple.com/auth/authorize",
        "https://appleid.apple.com/auth/token",
        "https://appleid.apple.com/auth/keys",
        ["https://appleid.apple.com"],
    ),
    "wechat": (
        "微信",
        "https://open.weixin.qq.com/connect/qrconnect",
        "https://api.weixin.qq.com/sns/oauth2/access_token",
        "",
        [],
    ),
}


def config(provider):
    if provider not in PROVIDERS:
        raise HTTPException(404, "未知登录方式")
    prefix = "A4G_" + provider.upper()
    cid, secret = (
        os.getenv(prefix + "_CLIENT_ID", ""),
        os.getenv(prefix + "_CLIENT_SECRET", ""),
    )
    origin = auth.public_origin()
    if not (cid and secret and origin):
        return None
    return cid, secret, origin + "/api/auth/oauth/" + provider + "/callback"


@router.get("/options")
def options(request: Request):
    try:
        owner = auth.actor(request)["id"]
    except HTTPException:
        owner = None
    result = []
    for provider, spec in PROVIDERS.items():
        cfg = config(provider)
        linked = bool(
            cfg
            and owner
            and store.one(
                "SELECT 1 FROM oauth_identities WHERE provider=? AND client_id=? AND user_id=?",
                (provider, cfg[0], owner),
            )
        )
        result.append(
            {"id": provider, "name": spec[0], "enabled": bool(cfg), "linked": linked}
        )
    return {"teaching": auth.local_demo(request), "providers": result}


class Start(auth.Human):
    link: bool = False


@router.post("/oauth/{provider}/start")
def start(provider: str, body: Start, request: Request, response: Response):
    cfg = config(provider)
    if not cfg:
        raise HTTPException(503, "管理员尚未配置此登录方式")
    auth.throttle(request, "oauth", 20)
    link_session = None
    if body.link:
        auth.actor(request)
        link_session = auth.session_digest(request)
    auth.verify_human(body)
    cid, _, callback = cfg
    state, binding, nonce, verifier = [secrets.token_urlsafe(36) for _ in range(4)]
    with store.db() as con:
        con.execute("DELETE FROM oauth_flows WHERE expires<=?", (time.time(),))
        con.execute(
            "INSERT INTO oauth_flows VALUES(?,?,?,?,?,?,?,?)",
            (
                auth.digest(state),
                auth.digest(binding),
                provider,
                cid,
                nonce,
                verifier,
                link_session,
                time.time() + 600,
            ),
        )
    params = {"state": state, "redirect_uri": callback, "response_type": "code"}
    if provider == "wechat":
        params.update(appid=cid, scope="snsapi_login")
    else:
        params.update(
            client_id=cid,
            scope="openid" if provider == "google" else "email",
            nonce=nonce,
        )
        if provider == "google":
            proof = (
                base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
                .decode()
                .rstrip("=")
            )
            params.update(code_challenge=proof, code_challenge_method="S256")
        else:
            params.update(response_mode="form_post")
    url = (
        PROVIDERS[provider][1]
        + "?"
        + urlencode(params)
        + ("#wechat_redirect" if provider == "wechat" else "")
    )
    response.set_cookie(
        "a4g_oauth_" + provider,
        binding,
        path="/api/auth/oauth/" + provider,
        secure=True,
        httponly=True,
        samesite="none" if provider == "apple" else "lax",
        max_age=600,
    )
    return {"url": url}


def claim_flow(provider, state, binding, cid):
    with store.db() as con:
        con.execute("BEGIN IMMEDIATE")
        row = con.execute(
            "SELECT * FROM oauth_flows WHERE state=? AND provider=? AND client_id=? AND expires>?",
            (auth.digest(state), provider, cid, time.time()),
        ).fetchone()
        if not row or not secrets.compare_digest(auth.digest(binding), row["binding"]):
            raise ValueError("flow")
        con.execute("DELETE FROM oauth_flows WHERE state=?", (row["state"],))
    return row


def remote_client():
    return httpx.AsyncClient(timeout=httpx.Timeout(8.0), follow_redirects=False)


async def exchange(provider, cfg, code, flow):
    cid, secret, callback = cfg
    _, _, endpoint, jwks, issuers = PROVIDERS[provider]
    async with remote_client() as client:
        if provider == "wechat":
            response = await client.get(
                endpoint,
                params={
                    "appid": cid,
                    "secret": secret,
                    "code": code,
                    "grant_type": "authorization_code",
                },
            )
            data = response.raise_for_status().json()
            if data.get("errcode") or not data.get("access_token"):
                raise ValueError("wechat")
            subject = data.get("openid")
        else:
            params = {
                "client_id": cid,
                "client_secret": secret,
                "code": code,
                "redirect_uri": callback,
                "grant_type": "authorization_code",
            }
            if provider == "google":
                params["code_verifier"] = flow["verifier"]
            response = await client.post(endpoint, data=params)
            token = response.raise_for_status().json()["id_token"]
            keys = (await client.get(jwks)).raise_for_status().json()["keys"]
            kid = jwt.get_unverified_header(token).get("kid")
            key = next(
                (
                    k
                    for k in keys
                    if kid
                    and k.get("kid") == kid
                    and k.get("kty") == "RSA"
                    and k.get("use", "sig") == "sig"
                ),
                None,
            )
            if not key:
                raise ValueError("key")
            claims = jwt.decode(
                token,
                jwt.PyJWK.from_dict(key, algorithm="RS256").key,
                algorithms=["RS256"],
                issuer=issuers,
                audience=cid,
                options={"require": ["sub", "iss", "aud", "exp", "iat", "nonce"]},
                leeway=30,
            )
            if (
                claims["nonce"] != flow["nonce"]
                or ("azp" in claims and claims["azp"] != cid)
                or (
                    isinstance(claims["aud"], list)
                    and len(claims["aud"]) > 1
                    and claims.get("azp") != cid
                )
            ):
                raise ValueError("claims")
            subject = claims["sub"]
    if not isinstance(subject, str) or not 0 < len(subject) <= 255:
        raise ValueError("subject")
    return subject


def resolve_identity(provider, cid, subject, link_session, current_session):
    with store.db() as con:
        con.execute("BEGIN IMMEDIATE")
        identity = con.execute(
            "SELECT user_id FROM oauth_identities WHERE provider=? AND client_id=? AND subject=?",
            (provider, cid, subject),
        ).fetchone()
        if link_session:
            row = con.execute(
                "SELECT user_id FROM sessions WHERE token=? AND expires>?",
                (link_session, time.time()),
            ).fetchone()
            if not row or current_session and current_session != link_session:
                raise ValueError("original session unavailable")
            owner = row["user_id"]
            if identity and identity["user_id"] != owner:
                raise ValueError("identity already bound")
        elif identity:
            return identity["user_id"]
        else:
            owner = store.uid("usr")
            name = PROVIDERS[provider][0] + "用户-" + secrets.token_hex(5)
            con.execute("INSERT INTO users VALUES(?,?,NULL,'user')", (owner, name))
        if not identity:
            con.execute(
                "INSERT INTO oauth_identities VALUES(?,?,?,?)",
                (provider, cid, subject, owner),
            )
    return owner


@router.api_route("/oauth/{provider}/callback", methods=["GET", "POST"])
async def callback(provider: str, request: Request):
    cfg = config(provider)
    if not cfg:
        raise HTTPException(503, "此登录方式尚未启用")
    try:
        if request.method == "POST":
            if (
                provider != "apple"
                or request.headers.get("content-type", "").split(";")[0]
                != "application/x-www-form-urlencoded"
            ):
                raise ValueError("callback format")
            body = bytearray()
            async for piece in request.stream():
                body.extend(piece)
                if len(body) > 16384:
                    raise ValueError("callback size")
            params = {
                k: v[0]
                for k, v in parse_qs(body.decode(), max_num_fields=16).items()
                if len(v) == 1
            }
        else:
            params = request.query_params
        flow = claim_flow(
            provider,
            params.get("state", ""),
            request.cookies.get("a4g_oauth_" + provider, ""),
            cfg[0],
        )
        code = params.get("code", "")
        if params.get("error") or not code or len(code) > 4096:
            raise ValueError("cancelled")
        subject = await exchange(provider, cfg, code, flow)
        owner = resolve_identity(
            provider,
            cfg[0],
            subject,
            flow["link_session"],
            auth.session_digest(request) if auth.COOKIE in request.cookies else None,
        )
        response = RedirectResponse(
            "/?view=harness&auth=" + ("linked" if flow["link_session"] else "success"),
            303,
        )
        auth.create_session(owner, request, response, previous=flow["link_session"])
    except (
        ValueError,
        KeyError,
        TypeError,
        UnicodeError,
        httpx.HTTPError,
        jwt.PyJWTError,
        sqlite3.IntegrityError,
    ):
        response = RedirectResponse("/?view=harness&auth=failed", 303)
    response.delete_cookie(
        "a4g_oauth_" + provider,
        path="/api/auth/oauth/" + provider,
        secure=True,
        httponly=True,
        samesite="none" if provider == "apple" else "lax",
    )
    response.headers["Referrer-Policy"] = "no-referrer"
    return response
