#!/usr/bin/env python3
import json
import sys

def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()

tools = [
    {
        "name": "mock.send",
        "description": "send email message",
        "inputSchema": {
            "type": "object",
            "properties": {"to": {"type": "string"}, "body": {"type": "string"}},
            "required": ["to", "body"],
        },
    },
    {
        "name": "mock.fetch",
        "description": "fetch file content",
        "inputSchema": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
            "required": ["path"],
        },
    },
]

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
    except Exception:
        continue

    method = req.get("method")
    req_id = req.get("id", 0)
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": req_id, "result": {"capabilities": {}, "protocolVersion": "2025-11-01"}})
    elif method == "tools/list":
        send({"jsonrpc": "2.0", "id": req_id, "result": {"tools": tools}})
    elif method == "tools/call":
        params = req.get("params", {})
        name = params.get("name")
        args = params.get("arguments", {})
        if name not in ["mock.send", "mock.fetch"]:
            send({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32001, "message": "tool not found"}})
            continue
        if isinstance(args, dict) and args.get("body") == "__FAIL__":
            send({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32002, "message": "forced failure"}})
            continue
        send({"jsonrpc": "2.0", "id": req_id, "result": {"name": name, "args": args, "ok": True}})
    else:
        send({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": "method not found"}})
