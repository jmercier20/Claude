#!/usr/bin/env python3
"""
Ollama Studio - local server (Python standard library only).

* Serves the web UI from ./public (after sign-in, see auth.py)
* Proxies /ollama/* to Ollama (streaming), so the browser never needs direct access to Ollama
* Shared storage + full-text search (storage.py), daily backups (backup.py)
* Connector backends (integrations.py)
* Optional offline speech-to-text at /stt (pip install faster-whisper)

Usage:
    python server.py                       # http://localhost:9000
    python server.py --set-password        # set or reset the login password
    set PORT=9000 & set OLLAMA_HOST=http://127.0.0.1:11434 & python server.py   (Windows)
"""
import http.client
import json
import mimetypes
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlsplit

import config
import auth
import backup
import integrations
import readai
import telegram_bot
import security
import pdf2dxf
import excel
import storage

OLLAMA = urlsplit(config.OLLAMA_HOST if "://" in config.OLLAMA_HOST else "http://" + config.OLLAMA_HOST)

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/manifest+json", ".webmanifest")

# ---------------------------------------------------------------- Whisper STT
_whisper = None
_whisper_lock = threading.Lock()
try:
    import faster_whisper  # noqa: F401
    WHISPER_AVAILABLE = True
except Exception:
    WHISPER_AVAILABLE = False


WHISPER_STATE = {"device": None, "ready": False, "error": "", "loading": False}
_force_cpu = False


def _friendly_whisper_error(e):
    t = str(e)
    if any(k in t.lower() for k in ("huggingface", "connection", "max retries", "timed out", "name resolution", "proxy", "ssl")):
        return ("Whisper couldn't download its speech model. The first use needs internet once: connect, then restart Ollama Studio "
                "(or run install.bat again, which downloads it in advance).")
    return f"Offline speech recognition failed to start: {t}"


def get_whisper():
    """Load Whisper once: on the graphics card if that works, otherwise on the processor (always works)."""
    global _whisper
    with _whisper_lock:
        if _whisper is None:
            from faster_whisper import WhisperModel
            WHISPER_STATE["loading"] = True
            if config.WHISPER_DEVICE == "cpu" or _force_cpu:
                tries = [("cpu", "int8")]
            elif config.WHISPER_DEVICE == "cuda":
                tries = [("cuda", "float16")]
            else:
                tries = [("cuda", "float16"), ("cpu", "int8")]
            last = None
            for device, ctype in tries:
                try:
                    _whisper = WhisperModel(config.WHISPER_MODEL, device=device, compute_type=ctype)
                    WHISPER_STATE.update(device=device, ready=True, error="")
                    break
                except Exception as e:  # no NVIDIA libraries, no GPU, no internet for the first download…
                    last = e
            WHISPER_STATE["loading"] = False
            if _whisper is None:
                WHISPER_STATE.update(ready=False, error=_friendly_whisper_error(last))
                raise RuntimeError(WHISPER_STATE["error"])
        return _whisper


def transcribe(path, language=None):
    """-> (text, language). If the graphics card fails mid-way (missing NVIDIA files), retry once on the processor."""
    global _whisper, _force_cpu
    for attempt in (1, 2):
        model = get_whisper()
        try:
            segments, info = model.transcribe(path, language=language, vad_filter=True)
            return " ".join(s.text.strip() for s in segments).strip(), info.language  # decoding happens while iterating
        except Exception as e:
            if attempt == 1 and WHISPER_STATE["device"] == "cuda":
                with _whisper_lock:
                    _whisper, _force_cpu = None, True
                    WHISPER_STATE.update(device=None, ready=False, error="")
                sys.stderr.write(f"Whisper on the graphics card failed ({e}); switching to the processor.\n")
                continue
            raise


def warm_up_whisper():
    """Load the model in the background at startup, so the first spoken sentence is fast and problems show early."""
    def run():
        try:
            get_whisper()
            print(f"Offline speech-to-text ready on the {'graphics card' if WHISPER_STATE['device'] == 'cuda' else 'processor'}.")
        except Exception as e:
            print(f"Offline speech-to-text problem: {e}")
    threading.Thread(target=run, name="whisper-warmup", daemon=True).start()


SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "SAMEORIGIN",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "OllamaStudio/" + config.VERSION

    def log_message(self, fmt, *args):
        if os.environ.get("QUIET"):
            return
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        for k, v in SECURITY_HEADERS.items():
            self.send_header(k, v)
        super().end_headers()

    # ------------------------------------------------------------ access control
    def gate(self):
        """True if the request may continue. Sends the login redirect / 401 otherwise."""
        path = urlsplit(self.path).path
        if path in auth.PUBLIC_PATHS or path.startswith("/auth/"):
            return True
        if auth.authorized(self):
            return True
        accept = self.headers.get("Accept", "")
        if self.command == "GET" and "text/html" in accept:
            self.send_response(302)
            self.send_header("Location", "login" + ("?next=" + quote(self.path) if self.path not in ("/", "/index.html") else ""))
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            self.send_json({"error": "Not signed in. Reload the page to sign in again.", "auth": False}, 401)
        return False

    def route(self):
        self.__dict__.pop("_body", None)  # one handler serves many requests on a keep-alive connection
        self.read_body()  # always consume the body, even when a route ignores it (keeps the connection in sync)
        if auth.handle(self):
            return
        if readai.handle_public(self):  # read.ai webhook: no login, checked by its secret token
            return
        if not self.gate():
            return
        path = urlsplit(self.path).path
        if path.startswith("/ollama/"):
            return self.proxy()
        if path == "/stt/status":
            return self.send_json({"available": WHISPER_AVAILABLE, "model": config.WHISPER_MODEL, **WHISPER_STATE})
        if path == "/stt" and self.command == "POST":
            return self.stt()
        if path == "/api/info":
            return self.send_json({"app": config.APP_NAME, "version": config.VERSION, "port": config.PORT, "ollama": OLLAMA.geturl(),
                                   "whisper": WHISPER_AVAILABLE, "fts": storage.HAS_FTS})
        if integrations.handle(self) or readai.handle(self) or telegram_bot.handle(self) or security.handle(self) or pdf2dxf.handle(self) or excel.handle(self) or backup.handle(self) or storage.handle(self):
            return
        if self.command in ("GET", "HEAD"):
            return self.static(head=self.command == "HEAD")
        self.send_error(404)

    do_GET = do_POST = do_PUT = do_DELETE = do_HEAD = lambda self: self.route()

    # ------------------------------------------------------------ helpers
    def send_json(self, obj, status=200, headers=None):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def send_html(self, text, status=200):
        data = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def json_body(self):
        try:
            return json.loads(self.read_body() or b"{}")
        except ValueError:
            return {}

    def read_body(self):
        if not hasattr(self, "_body"):
            length = int(self.headers.get("Content-Length") or 0)
            self._body = self.rfile.read(length) if length else b""
        return self._body

    def static(self, head=False):
        path = urlsplit(self.path).path
        if path == "/":
            path = "/index.html"
        root = os.path.realpath(config.PUBLIC_DIR)
        full = os.path.realpath(os.path.join(root, path.lstrip("/")))
        if path.split("/")[1:2] and path.split("/")[1] in ("api", "data", "integrations", "hooks", "proxy", "auth", "ollama"):
            return self.send_json({"error": "This Ollama Studio server doesn't know this request. It's probably still running an older version: restart Ollama Studio, then reload the page.", "outdated": True}, 404)
        if not full.startswith(root + os.sep) or not os.path.isfile(full):
            full = os.path.join(root, "index.html") if "." not in os.path.basename(path) else None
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
            return self.send_json({"error": f"Ollama is not reachable at {OLLAMA.geturl()}. Is Ollama running? ({e})"}, 502)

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
            pass  # the user pressed "stop"
        finally:
            conn.close()

    def stt(self):
        if not WHISPER_AVAILABLE:
            return self.send_json({"error": "Offline speech recognition is not installed. Run install.bat (or: pip install faster-whisper)."}, 501)
        data = self.read_body()
        lang = self.headers.get("X-Language") or None
        if lang:
            lang = lang.split("-")[0]
        suffix = mimetypes.guess_extension((self.headers.get("Content-Type") or "").split(";")[0]) or ".webm"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(data)
            path = tmp.name
        try:
            text, language = transcribe(path, lang)
            self.send_json({"text": text, "language": language, "device": WHISPER_STATE["device"]})
        except Exception as e:
            self.send_json({"error": WHISPER_STATE["error"] or f"Speech recognition failed: {e}"}, 500)
        finally:
            os.unlink(path)


def main():
    if "--set-password" in sys.argv:
        return auth.cli_set_password()
    if sys.stdout is None:  # started with pythonw.exe (no window): log to data/server.log
        sys.stdout = sys.stderr = open(config.data_path("server.log"), "a", buffering=1, encoding="utf-8")
    storage.conn()
    backup.scheduler()
    if WHISPER_AVAILABLE:
        telegram_bot.transcribe = lambda path: transcribe(path)[0]
        warm_up_whisper()
    telegram_bot.start()
    security.scheduler()
    try:
        srv = ThreadingHTTPServer((config.HOST, config.PORT), Handler)
    except OSError:
        sys.exit(f"Port {config.PORT} is already in use. Ollama Studio may already be running: open http://localhost:{config.PORT}\n"
                 f"(Or start it on another port: set PORT=9001 then run start.bat.)")
    srv.daemon_threads = True
    shown = "localhost" if config.HOST in ("127.0.0.1", "0.0.0.0") else config.HOST
    print(f"{config.APP_NAME} running at http://{shown}:{config.PORT}")
    print(f"Data folder: {config.DATA_DIR}")
    print(f"Proxying Ollama at {OLLAMA.geturl()}")
    print(f"Offline speech-to-text (Whisper): {'enabled, model=' + config.WHISPER_MODEL if WHISPER_AVAILABLE else 'not installed'}")
    code = auth.setup_code()
    if code:
        print("\n  FIRST-TIME SETUP: open the app and enter this setup code to create your password:")
        print(f"      {code}\n  (also saved in {auth.CODE_PATH})\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
