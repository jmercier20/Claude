"""
Login for Ollama Studio.

* One password (stored only as a PBKDF2 hash in data/auth.json).
* Long-lived sessions (default 180 days) in an HttpOnly cookie. Only a hash of each session token is stored.
* First run: a one-time setup code is printed in the server window (and saved to data/SETUP-CODE.txt);
  enter it on the setup page together with the new password. Or run:  python server.py --set-password
* Optional: trust Tailscale identity. When `tailscale serve` forwards a request from your tailnet it adds a
  Tailscale-User-Login header. If enabled, requests from an allowed login are let in without a password.
"""
import hashlib
import hmac
import html
import json
import os
import secrets
import threading
import time

import config

AUTH_PATH = config.data_path("auth.json")
CODE_PATH = config.data_path("SETUP-CODE.txt")
COOKIE = "ollama_studio_session"  # distinct name: cookies are shared between ports on the same host
ITERATIONS = 310_000
_lock = threading.Lock()
_fails = {}  # ip -> [timestamps]
_setup_code = None

PUBLIC_PATHS = {"/login", "/auth/login", "/auth/setup", "/auth/status", "/img/favicon.png", "/img/logo.png",
                "/img/icon-192.png", "/img/icon-512.png", "/manifest.webmanifest"}


# ---------------------------------------------------------------- storage
def load():
    try:
        with open(AUTH_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save(cfg):
    config.write_private(AUTH_PATH, json.dumps(cfg, indent=2))


def hash_password(pw, salt=None, iterations=ITERATIONS):
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), iterations)
    return f"pbkdf2_sha256${iterations}${salt}${dk.hex()}"


def verify_password(pw, stored):
    try:
        _, it, salt, _h = stored.split("$")
        return hmac.compare_digest(hash_password(pw, salt, int(it)), stored)
    except Exception:
        return False


def token_hash(t):
    return hashlib.sha256(t.encode()).hexdigest()


def has_password():
    return bool(load().get("passwordHash"))


def set_password(pw, keep_session=None):
    with _lock:
        cfg = load()
        cfg["passwordHash"] = hash_password(pw)
        # changing the password signs out every other device
        cfg["sessions"] = {k: v for k, v in (cfg.get("sessions") or {}).items() if k == keep_session}
        save(cfg)
    try:
        os.remove(CODE_PATH)
    except OSError:
        pass


def setup_code():
    """One-time code needed to create the first password from the browser."""
    global _setup_code
    if has_password():
        return None
    if not _setup_code:
        _setup_code = "-".join(secrets.token_hex(2).upper() for _ in range(3))
        config.write_private(CODE_PATH, _setup_code + "\n")
    return _setup_code


# ---------------------------------------------------------------- sessions
def new_session(h):
    token = secrets.token_urlsafe(32)
    with _lock:
        cfg = load()
        days = int(cfg.get("sessionDays", 180))
        sessions = cfg.setdefault("sessions", {})
        now = time.time()
        for k in [k for k, v in sessions.items() if v.get("expires", 0) < now]:
            del sessions[k]
        sessions[token_hash(token)] = {"created": now, "expires": now + days * 86400, "lastSeen": now,
                                       "agent": (h.headers.get("User-Agent") or "")[:160]}
        save(cfg)
    return token, days


def cookie_header(h, token, days):
    secure = "; Secure" if is_https(h) else ""
    if token is None:
        return f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{secure}"
    return f"{COOKIE}={token}; Path=/; Max-Age={days * 86400}; HttpOnly; SameSite=Lax{secure}"


def is_https(h):
    return (h.headers.get("X-Forwarded-Proto") == "https" or bool(h.headers.get("Tailscale-User-Login"))
            or config.PUBLIC_URL.startswith("https://"))


def session_token(h):
    for part in (h.headers.get("Cookie") or "").split(";"):
        k, _, v = part.strip().partition("=")
        if k == COOKIE:
            return v
    return None


def _valid_session(token):
    if not token:
        return None
    th = token_hash(token)
    cfg = load()
    s = (cfg.get("sessions") or {}).get(th)
    if not s or s.get("expires", 0) < time.time():
        return None
    if time.time() - s.get("lastSeen", 0) > 3600:  # touch at most hourly
        with _lock:
            cfg = load()
            if th in cfg.get("sessions", {}):
                cfg["sessions"][th]["lastSeen"] = time.time()
                save(cfg)
    return th


def is_loopback(h):
    return h.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")


def tailscale_user(h):
    """The tailnet login forwarded by `tailscale serve` (only trusted when the request comes from localhost)."""
    login = h.headers.get("Tailscale-User-Login")
    return login if login and is_loopback(h) else None


def tailscale_allowed(h):
    ts = load().get("tailscale") or {}
    login = tailscale_user(h)
    return bool(ts.get("enabled") and login and login.lower() in [a.lower() for a in ts.get("allowed", [])])


def authorized(h):
    return bool(_valid_session(session_token(h))) or tailscale_allowed(h)


GLOBAL_LIMIT = 30  # wrong passwords from ALL addresses together, per 5 minutes


def _rate_limited(ip):
    """Slow down password guessing: 8 wrong tries per address, and 30 in total (so faking addresses doesn't help)."""
    now = time.time()
    for k in list(_fails):
        _fails[k] = [t for t in _fails[k] if now - t < 300]
        if not _fails[k]:
            del _fails[k]
    total = sum(len(v) for v in _fails.values())
    return len(_fails.get(ip, [])) >= 8 or total >= GLOBAL_LIMIT


def client_ip(h):
    """The visitor's address. X-Forwarded-For is only believed when the request comes through a proxy on this PC
    (tailscale serve); anyone else could write any address in that header."""
    peer = h.client_address[0]
    fwd = h.headers.get("X-Forwarded-For", "").split(",")[0].strip()
    return fwd if fwd and peer in ("127.0.0.1", "::1") else peer


# ---------------------------------------------------------------- pages
PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ollama Studio · Sign in</title><link rel="icon" href="img/favicon.png"><meta name="theme-color" content="#c62828">
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef2ec;color:#1c2620;font:15px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif}
.card{width:min(380px,calc(100vw - 32px));background:#fff;border:1px solid #cfdacb;border-radius:18px;padding:28px 24px;box-shadow:0 6px 30px rgba(30,50,35,.08)}
h1{font:600 24px/1.2 Georgia,serif;margin:12px 0 4px;text-align:center}p{color:#5b6a60;text-align:center;margin:0 0 18px}
img{display:block;margin:0 auto;width:56px;height:56px;border-radius:50%}
label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}
input{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #cfdacb;border-radius:10px;font:inherit;background:#fbfcfa}
input:focus{outline:2px solid #4f7a5f;border-color:transparent}
button{margin-top:18px;width:100%;padding:12px;border:0;border-radius:10px;background:#4f7a5f;color:#fff;font:600 15px/1 inherit;cursor:pointer}
button:hover{background:#3f6650}.err{color:#a33;font-size:14px;text-align:center;min-height:20px;margin-top:10px}
.hint{font-size:12.5px;color:#6b7a70;margin-top:6px}code{background:#eef2ec;padding:1px 5px;border-radius:5px}
</style></head><body><form class="card" id="f">
<img src="img/logo.png" alt=""><h1>Ollama Studio</h1><p>{{sub}}</p>{{fields}}
<button type="submit">{{button}}</button><div class="err" id="e"></div></form>
<script>
document.getElementById('f').onsubmit=async(ev)=>{ev.preventDefault();const e=document.getElementById('e');e.textContent='';
const data=Object.fromEntries(new FormData(ev.target));if(data.password2!==undefined&&data.password!==data.password2){e.textContent='The two passwords do not match.';return}
const r=await fetch('{{action}}',{method:'POST',headers:{'Content-Type':'application/json','X-OS-Client':'1'},body:JSON.stringify(data)});
const j=await r.json().catch(()=>({}));if(r.ok&&j.ok){location.href=new URLSearchParams(location.search).get('next')||'./';}else e.textContent=j.error||'Sign-in failed';};
document.querySelector('input').focus();
</script></body></html>"""


def _page(**kw):
    out = PAGE
    for k, v in kw.items():
        out = out.replace("{{" + k + "}}", v)
    return out


def login_page():
    if has_password():
        return _page(**{"sub": "Welcome back. Enter your password.", "button": "Sign in", "action": "auth/login",
                       "fields": '<label>Password</label><input type="password" name="password" autocomplete="current-password" required>'})
    setup_code()
    return _page(**{"sub": "First-time setup: choose a password.", "button": "Create password & sign in", "action": "auth/setup",
                   "fields": '<label>Setup code</label><input name="code" autocomplete="off" required placeholder="XXXX-XXXX-XXXX">'
                             '<div class="hint">Shown in the Ollama Studio server window and saved in <code>data/SETUP-CODE.txt</code>.</div>'
                             '<label>New password</label><input type="password" name="password" autocomplete="new-password" minlength="8" required>'
                             '<label>Repeat password</label><input type="password" name="password2" autocomplete="new-password" minlength="8" required>'})


# ---------------------------------------------------------------- routing
def handle(h):
    """Login routes. Returns True if handled."""
    path = h.path.partition("?")[0]
    if path == "/login" and h.command == "GET":
        h.send_html(login_page())
        return True
    if not path.startswith("/auth/"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    ip = client_ip(h)
    try:
        if path == "/auth/status":
            ts = load().get("tailscale") or {}
            h.send_json({"loggedIn": authorized(h), "hasPassword": has_password(), "tailscaleUser": tailscale_user(h),
                         "tailscale": {"enabled": bool(ts.get("enabled")), "allowed": ts.get("allowed", [])} if authorized(h) else None})
            return True
        if path == "/auth/login" and h.command == "POST":
            if _rate_limited(ip):
                h.send_json({"error": "Too many attempts. Wait 5 minutes and try again."}, 429)
                return True
            b = h.json_body()
            cfg = load()
            if not cfg.get("passwordHash") or not verify_password(str(b.get("password", "")), cfg["passwordHash"]):
                _fails.setdefault(ip, []).append(time.time())
                time.sleep(0.6)
                h.send_json({"error": "Wrong password."}, 401)
                return True
            token, days = new_session(h)
            h.send_json({"ok": True}, headers={"Set-Cookie": cookie_header(h, token, days)})
            return True
        if path == "/auth/setup" and h.command == "POST":
            b = h.json_body()
            if has_password():
                h.send_json({"error": "A password is already set. Sign in instead."}, 400)
                return True
            if _rate_limited(ip):
                h.send_json({"error": "Too many attempts. Wait 5 minutes and try again."}, 429)
                return True
            if not hmac.compare_digest(str(b.get("code", "")).strip().upper(), setup_code() or ""):
                _fails.setdefault(ip, []).append(time.time())
                h.send_json({"error": "Wrong setup code. Look in the server window or data/SETUP-CODE.txt."}, 401)
                return True
            pw = str(b.get("password", ""))
            if len(pw) < 8:
                h.send_json({"error": "Use at least 8 characters."}, 400)
                return True
            set_password(pw)
            token, days = new_session(h)
            h.send_json({"ok": True}, headers={"Set-Cookie": cookie_header(h, token, days)})
            return True

        # ---- everything below needs a signed-in user
        if not authorized(h):
            h.send_json({"error": "Not signed in"}, 401)
            return True
        current = _valid_session(session_token(h))
        if path == "/auth/logout" and h.command == "POST":
            with _lock:
                cfg = load()
                (cfg.get("sessions") or {}).pop(current, None)
                save(cfg)
            h.send_json({"ok": True}, headers={"Set-Cookie": cookie_header(h, None, 0)})
            return True
        if path == "/auth/logout-all" and h.command == "POST":
            with _lock:
                cfg = load()
                cfg["sessions"] = {}
                save(cfg)
            h.send_json({"ok": True}, headers={"Set-Cookie": cookie_header(h, None, 0)})
            return True
        if path == "/auth/password" and h.command == "POST":
            b = h.json_body()
            if not verify_password(str(b.get("current", "")), load().get("passwordHash", "")):
                h.send_json({"error": "Your current password is not correct."}, 400)
                return True
            if len(str(b.get("password", ""))) < 8:
                h.send_json({"error": "Use at least 8 characters."}, 400)
                return True
            set_password(str(b["password"]), keep_session=current)
            h.send_json({"ok": True})
            return True
        if path == "/auth/tailscale" and h.command == "POST":
            b = h.json_body()
            allowed = [a.strip() for a in b.get("allowed", []) if a and "@" in a]
            with _lock:
                cfg = load()
                cfg["tailscale"] = {"enabled": bool(b.get("enabled")) and bool(allowed), "allowed": allowed}
                save(cfg)
            h.send_json({"ok": True, "tailscale": cfg["tailscale"]})
            return True
    except Exception as e:
        h.send_json({"error": html.escape(str(e))}, 500)
        return True
    h.send_json({"error": "not found"}, 404)
    return True


def cli_set_password():
    import getpass
    pw = getpass.getpass("New Ollama Studio password (min 8 characters): ")
    if len(pw) < 8 or pw != getpass.getpass("Repeat: "):
        raise SystemExit("Passwords too short or do not match. Nothing changed.")
    set_password(pw)
    print("Password saved. All devices were signed out.")
