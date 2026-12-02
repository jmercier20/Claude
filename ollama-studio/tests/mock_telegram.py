#!/usr/bin/env python3
"""Fake Telegram Bot API for tests. Queue an incoming message with POST /_push {"text":..., "from":id}; see replies at GET /_sent."""
import json, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPDATES, SENT, LOCK = [], [], threading.Lock()
NEXT = [1]

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def send(self, obj, status=200):
        d = json.dumps(obj).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(d))); self.end_headers(); self.wfile.write(d)
    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}
    def do_GET(self):
        if self.path == "/_sent":
            return self.send(SENT)
        self.send({"ok": False}, 404)
    def do_POST(self):
        b = self.body()
        if self.path == "/_push":
            with LOCK:
                UPDATES.append({"update_id": NEXT[0], "message": {"message_id": NEXT[0], "chat": {"id": b.get("from", 42)}, "from": {"id": b.get("from", 42)}, "text": b["text"]}})
                NEXT[0] += 1
            return self.send({"ok": True})
        parts = self.path.strip("/").split("/")
        if len(parts) != 2 or not parts[0].startswith("bot"):
            return self.send({"ok": False, "description": "Not Found"}, 404)
        token, method = parts[0][3:], parts[1]
        if token != "123:TEST":
            return self.send({"ok": False, "description": "Unauthorized"}, 401)
        if method == "getMe":
            return self.send({"ok": True, "result": {"id": 1, "is_bot": True, "username": "studio_test_bot"}})
        if method == "getUpdates":
            off = b.get("offset", 0)
            end = time.time() + min(b.get("timeout", 0), 2)
            while time.time() < end:
                with LOCK:
                    ready = [u for u in UPDATES if u["update_id"] >= off]
                if ready:
                    return self.send({"ok": True, "result": ready})
                time.sleep(0.1)
            return self.send({"ok": True, "result": []})
        if method == "sendMessage":
            SENT.append(b)
            return self.send({"ok": True, "result": {"message_id": len(SENT)}})
        if method == "sendChatAction":
            return self.send({"ok": True, "result": True})
        self.send({"ok": False, "description": "unknown method"}, 400)

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 11998), H).serve_forever()
