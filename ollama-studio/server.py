#!/usr/bin/env python3
"""
Ollama Studio - local server.

* Serves the web UI from ./public
* Proxies /ollama/* to your Ollama instance (no CORS setup needed), with streaming
* Optional offline speech-to-text at /stt (requires `pip install faster-whisper`)
* Shared storage for chats/projects/files/settings so all devices stay in sync - see storage.py
* Connector backends (web search/fetch, webhooks, QuickBooks OAuth) - see integrations.py

Usage:
    python3 server.py                      # http://localhost:9000
    PORT=9000 OLLAMA_HOST=http://192.168.1.10:11434 python3 server.py
"""
import http.client
import json
import mimetypes
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import integrations
import storage

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")
PORT = int(os.environ.get("PORT", "9000"))
HOST = os.environ.get("BIND", "127.0.0.1")
OLLAMA = urlsplit(os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434"))
if not OLLAMA.scheme:
    OLLAMA = urlsplit("http://" + os.environ.get("OLLAMA_HOST"))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "base")

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")

# ---------------------------------------------------------------- Whisper STT
_whisper = None
_whisper_lock = threading.Lock()
try:
    import faster_whisper  # noqa: F401
    WHISPER_AVAILABLE = True
except Exception:
    WHISPER_AVAILABLE = False


def get_whisper():
    global _whisper
    with _whisper_lock:
        if _whisper is None:
            from faster_whisper import WhisperModel
            _whisper = WhisperModel(WHISPER_MODEL, device="auto", compute_type="int8")
        return _whisper


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "OllamaStudio/1.0"

    def log_message(self, fmt, *args):
        if os.environ.get("QUIET"):
            return
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # ------------------------------------------------------------ routing
    def do_GET(self):
        if self.path.startswith("/ollama/"):
            return self.proxy()
        if self.path.startswith("/stt/status"):
            return self.send_json({"available": WHISPER_AVAILABLE, "model": WHISPER_MODEL})
        if integrations.handle(self) or storage.handle(self):
            return
        return self.static()

    def do_POST(self):
        if self.path.startswith("/ollama/"):
            return self.proxy()
        if self.path.startswith("/stt"):
            return self.stt()
        if integrations.handle(self) or storage.handle(self):
            return
        self.send_error(404)

    def do_PUT(self):
        if storage.handle(self):
            return
        self.send_error(404)

    def do_DELETE(self):
        if self.path.startswith("/ollama/"):
            return self.proxy()
        if storage.handle(self):
            return
        self.send_error(404)

    def do_HEAD(self):
        return self.static(head=True)

    # ------------------------------------------------------------ helpers
    def send_json(self, obj, status=200):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_html(self, text, status=200):
        data = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def json_body(self):
        try:
            return json.loads(self.read_body() or b"{}")
        except ValueError:
            return {}

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length else b""

    def static(self, head=False):
        path = urlsplit(self.path).path
        if path == "/":
            path = "/index.html"
        full = os.path.realpath(os.path.join(ROOT, path.lstrip("/")))
        if not full.startswith(os.path.realpath(ROOT)) or not os.path.isfile(full):
            full = os.path.join(ROOT, "index.html") if "." not in os.path.basename(path) else None
            if not full:
                return self.send_error(404)
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def proxy(self):
        target = self.path[len("/ollama"):]
        body = self.read_body()
        Conn = http.client.HTTPSConnection if OLLAMA.scheme == "https" else http.client.HTTPConnection
        try:
            conn = Conn(OLLAMA.hostname, OLLAMA.port or (443 if OLLAMA.scheme == "https" else 11434), timeout=600)
            headers = {"Content-Type": self.headers.get("Content-Type", "application/json")}
            conn.request(self.command, target, body=body or None, headers=headers)
            resp = conn.getresponse()
        except Exception as e:
            return self.send_json({"error": f"Cannot reach Ollama at {OLLAMA.geturl()}: {e}"}, 502)

        self.send_response(resp.status)
        self.send_header("Content-Type", resp.getheader("Content-Type", "application/json"))
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            while True:
                chunk = resp.read1(65536)
                if not chunk:
                    break
                self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError):
            pass  # client pressed "stop"
        finally:
            conn.close()

    def stt(self):
        if not WHISPER_AVAILABLE:
            return self.send_json({"error": "faster-whisper not installed. Run: pip install faster-whisper"}, 501)
        data = self.read_body()
        lang = self.headers.get("X-Language") or None
        if lang:
            lang = lang.split("-")[0]
        suffix = mimetypes.guess_extension((self.headers.get("Content-Type") or "").split(";")[0]) or ".webm"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(data)
            path = tmp.name
        try:
            segments, info = get_whisper().transcribe(path, language=lang, vad_filter=True)
            text = " ".join(s.text.strip() for s in segments).strip()
            self.send_json({"text": text, "language": info.language})
        except Exception as e:
            self.send_json({"error": str(e)}, 500)
        finally:
            os.unlink(path)


def main():
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Ollama Studio running at http://{'localhost' if HOST in ('127.0.0.1', '0.0.0.0') else HOST}:{PORT}")
    print(f"Proxying Ollama at {OLLAMA.geturl()}")
    print(f"Offline speech-to-text (Whisper): {'enabled, model=' + WHISPER_MODEL if WHISPER_AVAILABLE else 'disabled (pip install faster-whisper)'}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
