"""Local Messages API fixture for the Claude Agent SDK integration test."""

import json
import os
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit


def text_content(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(text_content(item) for item in content)
    if isinstance(content, dict):
        return content.get("text", "")
    return ""


def reply_to_lookup(body):
    messages = body.get("messages", [])
    last = messages[-1].get("content", []) if messages else []
    tool_results = [item for item in last if item.get("type") == "tool_result"] if isinstance(last, list) else []
    names = {entry["name"] for entry in body.get("tools", [])}
    blocks = last if isinstance(last, list) else [last]
    texts = (text_content(block).strip() for block in blocks)
    topic = next((text for text in texts if text in ("hours", "rooms")), "")
    if tool_results:
        result = tool_results[0]
        answer = text_content(result.get("content")) if not result.get("is_error") else ""
        answer = answer.partition("<system-reminder>")[0].strip()
        block = {"type": "text", "text": answer or "No library data."}
        reason = "end_turn"
    elif "mcp__library__lookup" in names and topic in ("hours", "rooms"):
        block = {"type": "tool_use", "id": "toolu_fixture", "name": "mcp__library__lookup",
                 "input": {"topic": topic}}
        reason = "tool_use"
    else:
        block = {"type": "text", "text": "No library data."}
        reason = "end_turn"
    return block, reason


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send_json(self, status, body):
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_POST(self):
        path = urlsplit(self.path)
        if path.scheme or path.path != "/v1/messages":
            self._send_json(404, {"error": {"type": "not_found_error", "message": "Fixture route not found."}})
            return
        if (self.headers.get("Authorization") not in (None, "Bearer fixture-token")
                or self.headers.get("X-Api-Key") not in (None, "fixture-token")):
            self._send_json(401, {"error": {"type": "authentication_error", "message": "Expected fixture auth."}})
            return
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(body)
        block, reason = self.server.respond(body)

        usage = {"input_tokens": 8, "output_tokens": 3}
        message = {"id": f"msg_fixture_{len(self.server.requests)}", "type": "message", "role": "assistant",
                   "content": [block], "model": body.get("model", "claude-haiku-4-5-20251001"),
                   "stop_reason": reason, "stop_sequence": None, "usage": usage}
        if not body.get("stream"):
            self._send_json(200, message)
            return

        start_block = dict(block)
        if block["type"] == "tool_use":
            start_block["input"] = {}
            delta = {"type": "input_json_delta", "partial_json": json.dumps(block["input"])}
        else:
            start_block["text"] = ""
            delta = {"type": "text_delta", "text": block["text"]}
        events = [
            {"type": "message_start", "message": {**message, "content": [], "stop_reason": None}},
            {"type": "content_block_start", "index": 0, "content_block": start_block},
            {"type": "content_block_delta", "index": 0, "delta": delta},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": reason, "stop_sequence": None}, "usage": usage},
            {"type": "message_stop"},
        ]
        chunk = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(chunk)))
        self.end_headers()
        self.wfile.write(chunk)


class FakeClaude(ThreadingHTTPServer):
    def __init__(self, respond=reply_to_lookup):
        self.respond = respond
        super().__init__(("127.0.0.1", 0), Handler)
        self.requests = []


@contextmanager
def fake_claude(config_dir, respond=reply_to_lookup):
    with FakeClaude(respond) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_port}"
        environment = {
            "PATH": os.environ["PATH"],
            "ANTHROPIC_BASE_URL": url,
            "ANTHROPIC_AUTH_TOKEN": "fixture-token",
            "CLAUDE_CONFIG_DIR": str(config_dir),
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            "DISABLE_NON_ESSENTIAL_MODEL_CALLS": "1",
            "DISABLE_TELEMETRY": "1",
            "DISABLE_ERROR_REPORTING": "1",
            "DISABLE_AUTOUPDATER": "1",
            "HTTP_PROXY": url,
            "HTTPS_PROXY": url,
            "ALL_PROXY": url,
            "NO_PROXY": "127.0.0.1,localhost",
        }
        try:
            yield server, environment
        finally:
            server.shutdown()
            thread.join()
