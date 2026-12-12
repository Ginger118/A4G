"""Local MCP stdio reference server. Convert explicit power units on synthetic or user inputs."""

import json
import math
import sys

FACTORS = {"kW": 1, "MW": 1000, "GW": 1000000}
SCHEMA = {
    "type": "object",
    "required": ["value", "source", "target"],
    "additionalProperties": False,
    "properties": {
        "value": {"type": "number"},
        **{k: {"type": "string", "enum": list(FACTORS)} for k in ("source", "target")},
    },
}
TOOL = {
    "name": "convert_power",
    "description": "在 kW、MW 与 GW 之间转换功率数值。",
    "inputSchema": SCHEMA,
}


def reply(request):
    method = request.get("method")
    if method == "initialize":
        return {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "power-units", "version": "1.0"},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call":
        params = request["params"]
        if params.get("name") != "convert_power":
            raise KeyError("unknown tool")
        try:
            args = params["arguments"]
            value = args["value"]
            if not isinstance(value, (int, float)) or isinstance(value, bool):
                raise ValueError()
            result = value * FACTORS[args["source"]] / FACTORS[args["target"]]
            if not math.isfinite(result):
                raise ValueError()
            return {
                "content": [{"type": "text", "text": f"{result:g} {args['target']}"}]
            }
        except (KeyError, ValueError, TypeError, OverflowError):
            return {
                "isError": True,
                "content": [
                    {"type": "text", "text": "请提供有限功率数值以及有效单位。"}
                ],
            }
    raise KeyError("unknown method")


if __name__ == "__main__":
    for raw in sys.stdin:
        try:
            msg = json.loads(raw)
        except ValueError:
            continue
        if "id" not in msg:
            continue
        response = {"jsonrpc": "2.0", "id": msg["id"]}
        try:
            response["result"] = reply(msg)
        except KeyError:
            response["error"] = {"code": -32601, "message": "Method or tool not found"}
        print(json.dumps(response, ensure_ascii=False), flush=True)
