"""Exercise the production ASGI routes with temporary accounts and provider fixtures."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import time
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src/backend"))


def verify():
    from app import accounts, social, storage
    from app.main import app

    checks = []

    def check(label, passed):
        assert passed, label
        checks.append(label)

    storage.init()
    old_pass = secrets.token_urlsafe(20)
    salt = secrets.token_hex(16)
    legacy = (
        salt
        + ":"
        + hashlib.scrypt(
            old_pass.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1
        ).hex()
    )
    storage.execute(
        "INSERT INTO users VALUES('legacy-id','13900000001',?,'user')", (legacy,)
    )
    storage.asset("legacy-id", "history.md", "knowledge", "historical content")
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update(kid="fixture", use="sig")
    state = {}

    def provider(request):
        if request.url.path.endswith(("keys", "certs")):
            return httpx.Response(200, json={"keys": [jwk]})
        prov = state["provider"]
        if prov == "wechat":
            assert (
                request.url.params["appid"] == "fixture-wechat"
                and request.url.params["code"] == "authorized-demo-code"
            )
            return httpx.Response(
                200, json={"openid": "synthetic-sub", "access_token": "fixture"}
            )
        params = parse_qs(request.content.decode())
        assert params["code"] == ["authorized-demo-code"] and params[
            "redirect_uri"
        ] == [social.config(prov)[2]]
        if prov == "google":
            expected = (
                __import__("base64")
                .urlsafe_b64encode(
                    hashlib.sha256(params["code_verifier"][0].encode()).digest()
                )
                .decode()
                .rstrip("=")
            )
            assert expected == state["pkce"]
        claims = {
            "iss": social.PROVIDERS[prov][4][0],
            "sub": "synthetic-sub",
            "aud": "fixture-" + prov,
            "exp": int(time.time()) + 60,
            "iat": int(time.time()),
            "nonce": state["nonce"],
            "email": "person@example.org",
        }
        claims.update(state.get("override", {}))
        return httpx.Response(
            200,
            json={
                "id_token": jwt.encode(
                    claims,
                    state.pop("signer", key),
                    algorithm="RS256",
                    headers={"kid": "fixture"},
                )
            },
        )

    values = {"A4G_PUBLIC_ORIGIN": "https://a4g.test"}
    for p in social.PROVIDERS:
        values["A4G_" + p.upper() + "_CLIENT_ID"] = "fixture-" + p
        values["A4G_" + p.upper() + "_CLIENT_SECRET"] = "test-only"
    with (
        patch.dict(os.environ, values),
        patch.object(
            social,
            "remote_client",
            lambda: httpx.AsyncClient(transport=httpx.MockTransport(provider)),
        ),
        patch.object(accounts, "new_code", return_value="RT56CQ"),
        TestClient(app, base_url="https://a4g.test", follow_redirects=False) as c,
    ):

        def proof():
            res = c.get("/api/auth/challenge")
            assert res.status_code == 200, res.text
            data = res.json()
            assert "answer" not in data and data["image"].startswith(
                "data:image/png;base64,"
            )
            return {"challenge_id": data["id"], "challenge_answer": "rt56cq"}

        password = secrets.token_urlsafe(24)

        def credentials(value, pwd=password):
            return {"identifier": value, "password": pwd}

        def signin(value, pwd=password):
            return c.post(
                "/api/auth/login", json={**credentials(value, pwd), **proof()}
            )

        def begin(p, link=False):
            out = c.post(
                "/api/auth/oauth/" + p + "/start", json={**proof(), "link": link}
            )
            assert out.status_code == 200, out.text
            params = {
                k: v[0] for k, v in parse_qs(urlsplit(out.json()["url"]).query).items()
            }
            state.update(
                provider=p,
                nonce=params.get("nonce"),
                pkce=params.get("code_challenge"),
                override={},
            )
            return params["state"]

        def finish(p, token, **changes):
            args = {"state": token, "code": "authorized-demo-code", **changes}
            dest = "/api/auth/oauth/" + p + "/callback"
            return c.post(dest, data=args) if p == "apple" else c.get(dest, params=args)

        def success(res):
            return res.status_code == 303 and res.headers["location"].endswith(
                ("=success", "=linked")
            )

        check(
            "公开站点关闭教学登录且前端只收到提供方可用状态",
            c.get("/api/auth/options").json()["teaching"] == False
            and "fixture" not in c.get("/api/auth/options").text,
        )
        check(
            "注册必须完成服务端人机验证",
            c.post(
                "/api/auth/register", json=credentials("person@example.org")
            ).status_code
            == 400,
        )
        check(
            "校验新密码最少长度",
            c.post(
                "/api/auth/register", json=credentials("person@example.org", "short")
            ).status_code
            == 422,
        )
        used = proof()
        bad = {**credentials("person@example.org"), **used}
        check(
            "错误验证码拒绝且只能尝试一次",
            c.post(
                "/api/auth/register", json={**bad, "challenge_answer": "wrong"}
            ).status_code
            == 400
            and c.post("/api/auth/register", json=bad).status_code == 400,
        )
        expired = proof()
        storage.execute(
            "UPDATE auth_challenges SET expires=0 WHERE id=?",
            (expired["challenge_id"],),
        )
        check(
            "过期验证码拒绝",
            c.post(
                "/api/auth/register",
                json={**credentials("person@example.org"), **expired},
            ).status_code
            == 400,
        )
        check(
            "邮箱注册成功",
            c.post(
                "/api/auth/register",
                json={**credentials("Person@EXAMPLE.ORG"), **proof()},
            ).status_code
            == 201,
        )
        check(
            "邮箱大小写归一且重复注册不覆盖",
            c.post(
                "/api/auth/register",
                json={**credentials("person@example.org"), **proof()},
            ).status_code
            == 409,
        )
        check(
            "手机号支持 +86 与空格",
            c.post(
                "/api/auth/register",
                json={**credentials("+86 138 0000 0002"), **proof()},
            ).status_code
            == 201,
        )
        check(
            "带国际区号的手机号可以注册并登录",
            c.post(
                "/api/auth/register",
                json={**credentials("+1 (202) 555-0189"), **proof()},
            ).status_code
            == 201
            and signin("+12025550189").status_code == 200,
        )
        hashes = storage.many(
            "SELECT password FROM users WHERE username IN ('person@example.org','13800000002')"
        )
        check(
            "相同口令独立加盐并采用 scrypt",
            len(hashes) == 2
            and len({r["password"] for r in hashes}) == 2
            and all(
                r["password"].startswith("scrypt-v2:") and password not in r["password"]
                for r in hashes
            ),
        )
        check(
            "错误口令与未知账号均拒绝",
            signin("person@example.org", "wrong").status_code
            == signin("nobody@example.org", "wrong").status_code
            == 401,
        )
        check(
            "旧手机号登录时原位升级并保留私有历史",
            signin("+86 13900000001", old_pass).json()["id"] == "legacy-id"
            and storage.one("SELECT password FROM users WHERE id='legacy-id'")[
                "password"
            ].startswith("scrypt-v2:")
            and c.get("/api/assets").json()[0]["name"] == "history.md",
        )
        check(
            "新手机号登录显示脱敏标识",
            signin("13800000002").json()["username"] == "138****0002",
        )
        login = signin("PERSON@example.org")
        owner = login.json()["id"]
        check(
            "邮箱登录、HTTPS 安全会话及账号隔离",
            login.json()["username"] == "p***@example.org"
            and all(
                s in login.headers["set-cookie"]
                for s in ("HttpOnly", "Secure", "SameSite=lax")
            )
            and c.get("/api/assets").json() == [],
        )
        check(
            "跨站提交被拒绝",
            c.post(
                "/api/auth/logout", json={}, headers={"Origin": "https://other.test"}
            ).status_code
            == 403,
        )
        # The provider's email matches the password user. A fresh subject gets its own account.
        token = begin("google")
        state["override"] = {"sub": "new-subject"}
        check(
            "首次第三方登录创建独立普通用户且不会凭同名邮箱合并",
            success(finish("google", token))
            and c.get("/api/auth/me").json()["id"] != owner
            and c.get("/api/auth/me").json()["role"] == "user",
        )
        signin("person@example.org")
        for p in social.PROVIDERS:
            token = begin(p, True)
            accepted = finish(p, token)
            check(
                p + " 授权码绑定到当前账号",
                success(accepted) and c.get("/api/auth/me").json()["id"] == owner,
            )
            check(
                p + " 回调限用一次",
                finish(p, token).headers["location"].endswith("=failed"),
            )
            c.post("/api/auth/logout")
            check(
                p + " 独立登录返回原有账号",
                success(finish(p, begin(p)))
                and c.get("/api/auth/me").json()["id"] == owner,
            )
        check(
            "设置页可见三种绑定状态",
            all(p["linked"] for p in c.get("/api/auth/options").json()["providers"]),
        )
        signin("13800000002")
        check(
            "已绑定的第三方身份保留原归属",
            finish("google", begin("google", True))
            .headers["location"]
            .endswith("=failed")
            and c.get("/api/auth/me").json()["id"] != owner,
        )
        token = begin("apple", True)
        c.post("/api/auth/logout")
        check(
            "绑定发起后退出会话则绑定失败",
            finish("apple", token).headers["location"].endswith("=failed"),
        )
        token = begin("google")
        state["override"] = {"nonce": "different"}
        check(
            "拒绝 nonce 不符的已签名身份",
            finish("google", token).headers["location"].endswith("=failed"),
        )
        token = begin("apple")
        state["override"] = {"aud": "other-app"}
        check(
            "拒绝发给其他应用的身份",
            finish("apple", token).headers["location"].endswith("=failed"),
        )
        token = begin("apple")
        state["signer"] = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        check(
            "拒绝签名不匹配的身份令牌",
            finish("apple", token).headers["location"].endswith("=failed"),
        )
        token = begin("wechat")
        with TestClient(
            app, base_url="https://a4g.test", follow_redirects=False
        ) as other:
            result = other.get(
                "/api/auth/oauth/wechat/callback",
                params={"state": token, "code": "authorized-demo-code"},
            )
            check(
                "回调绑定到最初发起授权的浏览器",
                result.headers["location"].endswith("=failed")
                and not other.cookies.get(accounts.COOKIE),
            )
        check(
            "取消授权返回可恢复的登录提示",
            finish("wechat", begin("wechat"), error="access_denied")
            .headers["location"]
            .endswith("=failed"),
        )
        check("注销后必须重新认证", c.get("/api/auth/me").status_code == 401)
        with patch.dict(os.environ, {"A4G_APPLE_CLIENT_SECRET": ""}):
            check(
                "缺少应用凭据时明确禁用",
                not next(
                    v
                    for v in c.get("/api/auth/options").json()["providers"]
                    if v["id"] == "apple"
                )["enabled"]
                and c.post("/api/auth/oauth/apple/start", json={}).status_code == 503,
            )
        check(
            "接口验证错误不回显口令",
            password
            not in c.post(
                "/api/auth/login",
                json={**credentials("person@example.org"), "unknown": password},
            ).text,
        )
        storage.execute("DELETE FROM auth_limits")
        for _ in range(15):
            c.post("/api/auth/login", json=credentials("person@example.org"))
        check(
            "超过请求限额返回重试时间",
            c.post(
                "/api/auth/login", json=credentials("person@example.org")
            ).status_code
            == 429,
        )
    return {
        "checks": checks,
        "count": len(checks),
        "scope": "FastAPI + SQLite + generated RSA keys + mock provider HTTPS responses; no external user credentials",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        os.environ["AGENT_RUNTIME_DIR"] = folder
        result = verify()
    if args.json:
        args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))
