"""Bounded MCP stdio client for project-configured tools (protocol 2025-06-18)."""

import asyncio
import json
import os
import sys
from pathlib import Path

import jsonschema
from pydantic import Field
from .. import storage as store
from ..agent.contracts import ToolArguments
from ..config import settings

VERSION = "2025-06-18"


class Discover(ToolArguments):
    server: str | None = Field(default=None, max_length=80)


class Invoke(ToolArguments):
    server: str = Field(max_length=80)
    tool: str = Field(max_length=100)
    arguments: dict


def servers(owner):
    path = settings.root / "config" / "harness-mcp.json"
    if not path.is_file():
        return {}
    user = store.one("SELECT username FROM users WHERE id=?", (owner,))
    if not user:
        return {}
    try:
        configs = json.loads(path.read_text(encoding="utf-8"))
        return {
            name: cfg
            for name, cfg in configs.items()
            if "*" in cfg["users"] or user["username"] in cfg["users"]
        }
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        raise ValueError("项目 MCP 配置无效") from e


async def exchange(cfg, invoke=None):
    command = [sys.executable if v == "{python}" else v for v in cfg["command"]]
    env = {
        k: os.environ[k]
        for k in ("PATH", "SystemRoot", "TMPDIR", "TEMP", "TMP")
        if k in os.environ
    }
    env["PYTHONUTF8"] = "1"
    seq = 0
    async with asyncio.timeout(12):
        proc = await asyncio.create_subprocess_exec(
            *command,
            cwd=settings.root,
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=256 * 1024,
        )

        async def send(obj):
            proc.stdin.write(
                (
                    json.dumps({"jsonrpc": "2.0", **obj}, ensure_ascii=False) + "\n"
                ).encode()
            )
            await proc.stdin.drain()

        async def rpc(method, params):
            nonlocal seq
            seq += 1
            await send({"id": seq, "method": method, "params": params})
            for _ in range(32):
                line = await proc.stdout.readline()
                if not line:
                    raise ValueError("MCP 服务提前退出")
                msg = json.loads(line)
                if "method" in msg:
                    if msg.get("method") == "ping" and "id" in msg:
                        await send({"id": msg["id"], "result": {}})
                    elif "id" in msg:
                        await send(
                            {
                                "id": msg["id"],
                                "error": {
                                    "code": -32601,
                                    "message": "Unsupported client method",
                                },
                            }
                        )
                    continue
                if msg.get("jsonrpc") != "2.0" or msg.get("id") != seq:
                    raise ValueError("MCP 响应编号或格式无效")
                if "error" in msg:
                    raise ValueError("MCP 服务返回协议错误")
                return msg["result"]
            raise ValueError("MCP 服务发送了过多通知")

        try:
            hello = await rpc(
                "initialize",
                {
                    "protocolVersion": VERSION,
                    "capabilities": {},
                    "clientInfo": {"name": "a4g", "version": settings.version},
                },
            )
            if hello.get("protocolVersion") != VERSION or "tools" not in hello.get(
                "capabilities", {}
            ):
                raise ValueError("MCP 服务工具能力或协议版本不兼容")
            await send({"method": "notifications/initialized"})
            tools, seen, cursor = {}, set(), None
            for _ in range(16):
                page = await rpc("tools/list", {"cursor": cursor} if cursor else {})
                for t in page.get("tools", []):
                    if t["name"] in cfg["tools"]:
                        tools[t["name"]] = {
                            k: t[k]
                            for k in ("name", "description", "inputSchema")
                            if k in t
                        }
                cursor = page.get("nextCursor")
                if not cursor:
                    break
                if cursor in seen:
                    raise ValueError("MCP 工具目录游标重复")
                seen.add(cursor)
            else:
                raise ValueError("MCP 工具目录过大")
            if invoke is None:
                return {"tools": list(tools.values())}
            if invoke.tool not in tools:
                raise ValueError("此 MCP 工具未获授权或未由服务提供")
            schema = tools[invoke.tool]["inputSchema"]
            if not jsonschema.validators.validator_for(schema)(schema).is_valid(
                invoke.arguments
            ):
                raise ValueError("MCP 工具参数与服务声明不符")
            output = await rpc(
                "tools/call", {"name": invoke.tool, "arguments": invoke.arguments}
            )
            if output.get("isError"):
                raise ValueError(
                    "MCP 工具失败：" + str(output.get("content", []))[:220]
                )
            return {
                "server": invoke.server,
                "tool": invoke.tool,
                "content": output.get("content", []),
                "structuredContent": output.get("structuredContent"),
            }
        finally:
            proc.stdin.close()
            try:
                await asyncio.wait_for(proc.wait(), 0.7)
            except asyncio.TimeoutError:
                if proc.returncode is None:
                    proc.kill()
                await proc.wait()


async def discover(args, ctx):
    allowed = servers(ctx.owner)
    if args.server is None:
        return {"servers": sorted(allowed)}
    if args.server not in allowed:
        raise ValueError("MCP 服务不可用")
    return await exchange(allowed[args.server])


async def invoke(args, ctx):
    cfg = servers(ctx.owner).get(args.server)
    if not cfg or args.tool not in cfg["tools"]:
        raise ValueError("此 MCP 工具未获授权")
    return await exchange(cfg, args)
