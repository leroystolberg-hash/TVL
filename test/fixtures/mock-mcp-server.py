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
        "description": "fetch memory value",
        "inputSchema": {
            "type": "object",
            "properties": {"key": {"type": "string"}},
            "required": ["key"],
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
        send({"jsonrpc": "2.0", "id": req_id, "result": {"name": params.get("name"), "args": params.get("arguments", {}), "ok": True}})
    else:
        send({"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": "method not found"}})
