"""
Server-side helpers for Ollama Studio connectors.

* /proxy/fetch      - fetch a web page and return readable text (web plugin)
* /proxy/search     - simple web search (DuckDuckGo HTML, no API key)
* /proxy/http       - generic HTTP call for custom webhook tools (avoids browser CORS)
* /integrations/quickbooks/*  - QuickBooks Online OAuth2 + read-only API access

Secrets and tokens are stored in ./data/integrations.json (git-ignored, readable only by you).
"""
import base64
import html
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
STORE_PATH = os.path.join(DATA_DIR, "integrations.json")
_lock = threading.Lock()
UA = "Mozilla/5.0 (compatible; OllamaStudio/1.0)"
MAX_BYTES = 5 * 1024 * 1024


# ---------------------------------------------------------------- storage
def load_store():
    try:
        with open(STORE_PATH) as f:
            return json.load(f)
    except Exception:
        return {}


def save_store(store):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = STORE_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump(store, f, indent=2)
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, STORE_PATH)


# ---------------------------------------------------------------- http helpers
def http_request(url, method="GET", headers=None, body=None, timeout=30):
    if not re.match(r"^https?://", url or "", re.I):
        raise ValueError("Only http(s) URLs are allowed")
    h = {"User-Agent": UA}
    h.update(headers or {})
    data = body.encode() if isinstance(body, str) else body
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, dict(r.headers), r.read(MAX_BYTES)
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read(MAX_BYTES)


class _TextExtractor(HTMLParser):
    SKIP = {"script", "style", "noscript", "svg", "head", "template", "iframe"}
    BLOCK = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "header", "footer", "table", "ul", "ol", "pre", "blockquote"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip, self.title, self._in_title = [], 0, "", False

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        if tag == "title":
            self._in_title = True
        if tag in self.BLOCK:
            self.out.append("\n")
        if tag == "a":
            href = dict(attrs).get("href")
            if href and href.startswith("http"):
                self._href = href

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip:
            self.skip -= 1
        if tag == "title":
            self._in_title = False
        if tag in self.BLOCK:
            self.out.append("\n")

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif not self.skip:
            self.out.append(data)

    def text(self):
        t = "".join(self.out)
        t = re.sub(r"[ \t\r\f\v]+", " ", t)
        t = re.sub(r"\n\s*\n+", "\n\n", t)
        return t.strip()


def html_to_text(raw):
    p = _TextExtractor()
    p.feed(raw)
    return p.title.strip(), p.text()


def decode(body, headers):
    ctype = headers.get("Content-Type", "")
    m = re.search(r"charset=([\w-]+)", ctype)
    try:
        return body.decode(m.group(1) if m else "utf-8", errors="replace")
    except LookupError:
        return body.decode("utf-8", errors="replace")


# ---------------------------------------------------------------- web tools
def web_fetch(url, max_chars=60000):
    status, headers, body = http_request(url, headers={"Accept": "text/html,application/json,text/plain,*/*"})
    ctype = headers.get("Content-Type", "")
    text = decode(body, headers)
    title = ""
    if "html" in ctype or text.lstrip().lower().startswith(("<!doctype", "<html")):
        title, text = html_to_text(text)
    return {"status": status, "url": url, "title": title, "contentType": ctype, "text": text[:max_chars], "truncated": len(text) > max_chars}


def web_search(query, count=8):
    url = "https://html.duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query})
    status, headers, body = http_request(url)
    page = decode(body, headers)
    results = []
    for m in re.finditer(r'<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>(.*?)(?=<a[^>]+class="result__a"|$)', page, re.S):
        href, title, rest = m.groups()
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(html.unescape(href)).query)
        link = q.get("uddg", [html.unescape(href)])[0]
        sn = re.search(r'class="result__snippet"[^>]*>(.*?)</a>', rest, re.S)
        strip = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()
        results.append({"title": strip(title), "url": link, "snippet": strip(sn.group(1) if sn else "")})
        if len(results) >= count:
            break
    return {"query": query, "results": results}


def generic_http(spec):
    method = (spec.get("method") or "GET").upper()
    headers = spec.get("headers") or {}
    body = spec.get("body")
    if body is not None and not isinstance(body, (str, bytes)):
        body = json.dumps(body)
        headers.setdefault("Content-Type", "application/json")
    status, rh, rb = http_request(spec["url"], method=method, headers=headers, body=body, timeout=60)
    text = decode(rb, rh)
    if "html" in rh.get("Content-Type", ""):
        text = html_to_text(text)[1]
    return {"status": status, "contentType": rh.get("Content-Type", ""), "body": text[:60000]}


# ---------------------------------------------------------------- QuickBooks Online
QB_AUTH = "https://appcenter.intuit.com/connect/oauth2"
QB_TOKEN = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer"
QB_REVOKE = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke"
QB_API = {"sandbox": "https://sandbox-quickbooks.api.intuit.com", "production": "https://quickbooks.api.intuit.com"}
_qb_states = {}


def qb_cfg():
    return load_store().get("quickbooks", {})


def qb_save(cfg):
    with _lock:
        store = load_store()
        store["quickbooks"] = cfg
        save_store(store)


def qb_redirect_uri(headers):
    """Callback URL as seen by the browser (works behind `tailscale serve` / reverse proxies)."""
    base = os.environ.get("PUBLIC_URL", "").rstrip("/")
    if not base:
        proto = headers.get("X-Forwarded-Proto") or ("https" if headers.get("Tailscale-User-Login") else "http")
        base = f"{proto}://{headers.get('X-Forwarded-Host') or headers.get('Host')}"
    return f"{base}/integrations/quickbooks/callback"


def qb_token_call(cfg, form):
    basic = base64.b64encode(f"{cfg['clientId']}:{cfg['clientSecret']}".encode()).decode()
    status, _, body = http_request(QB_TOKEN, "POST", {
        "Authorization": "Basic " + basic, "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded"}, urllib.parse.urlencode(form))
    data = json.loads(body or b"{}")
    if status != 200:
        raise RuntimeError(data.get("error_description") or data.get("error") or f"Token error {status}")
    cfg["accessToken"] = data["access_token"]
    cfg["refreshToken"] = data.get("refresh_token", cfg.get("refreshToken"))
    cfg["expiresAt"] = time.time() + int(data.get("expires_in", 3600)) - 60
    return cfg


def qb_access_token():
    cfg = qb_cfg()
    if not cfg.get("refreshToken"):
        raise RuntimeError("QuickBooks is not connected. Connect it on the Connectors page.")
    if time.time() >= cfg.get("expiresAt", 0):
        cfg = qb_token_call(cfg, {"grant_type": "refresh_token", "refresh_token": cfg["refreshToken"]})
        qb_save(cfg)
    return cfg


def qb_api(path, params=None):
    if not re.match(r"^(query|reports/\w+|companyinfo/\d+|\w+/\d+)$", path or ""):
        raise ValueError("Only read-only QuickBooks endpoints are allowed")
    cfg = qb_access_token()
    q = dict(params or {})
    q.setdefault("minorversion", "75")
    url = f"{QB_API[cfg.get('environment', 'sandbox')]}/v3/company/{cfg['realmId']}/{path}?{urllib.parse.urlencode(q)}"
    status, _, body = http_request(url, headers={"Authorization": "Bearer " + cfg["accessToken"], "Accept": "application/json"})
    data = json.loads(body or b"{}")
    if status >= 400:
        fault = data.get("Fault", {}).get("Error", [{}])[0]
        raise RuntimeError(fault.get("Detail") or fault.get("Message") or f"QuickBooks error {status}")
    return data


def qb_status():
    cfg = qb_cfg()
    out = {"configured": bool(cfg.get("clientId") and cfg.get("clientSecret")), "connected": bool(cfg.get("refreshToken")),
           "environment": cfg.get("environment", "sandbox"), "clientId": cfg.get("clientId", ""), "company": cfg.get("company", "")}
    return out


CALLBACK_HTML = """<!doctype html><meta charset="utf-8"><title>Connected</title>
<body style="font-family:sans-serif;background:#ececec;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h2>%s</h2><p>%s</p><p>You can close this window.</p></div>
<script>try{new BroadcastChannel('os-oauth').postMessage(%s)}catch(e){}setTimeout(()=>window.close(),1200)</script>"""


# ---------------------------------------------------------------- request routing
def handle(h):
    """Route a request from the main server's handler. Returns True if handled."""
    path, _, qs = h.path.partition("?")
    query = dict(urllib.parse.parse_qsl(qs))
    if not (path.startswith("/proxy/") or path.startswith("/integrations/")):
        return False
    # Block cross-site requests from other web pages (a custom header forces a CORS preflight we never approve).
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    try:
        if path == "/proxy/fetch" and h.command == "POST":
            return h.send_json(web_fetch(h.json_body()["url"])) or True
        if path == "/proxy/search" and h.command == "POST":
            b = h.json_body()
            return h.send_json(web_search(b["query"], int(b.get("count", 8)))) or True
        if path == "/proxy/http" and h.command == "POST":
            return h.send_json(generic_http(h.json_body())) or True

        if not path.startswith("/integrations/quickbooks"):
            return False
        sub = path[len("/integrations/quickbooks"):]
        if sub == "/status":
            return h.send_json(qb_status()) or True
        if sub == "/config" and h.command == "POST":
            b = h.json_body()
            cfg = qb_cfg()
            if b.get("clientId") is not None:
                if b["clientId"] != cfg.get("clientId"):
                    cfg = {}  # new app -> drop old tokens
                cfg["clientId"] = b["clientId"].strip()
            if b.get("clientSecret"):
                cfg["clientSecret"] = b["clientSecret"].strip()
            cfg["environment"] = b.get("environment", cfg.get("environment", "sandbox"))
            qb_save(cfg)
            return h.send_json(qb_status()) or True
        if sub == "/connect":
            cfg = qb_cfg()
            if not (cfg.get("clientId") and cfg.get("clientSecret")):
                return h.send_html(CALLBACK_HTML % ("Not configured", "Enter your Client ID and Secret first.", json.dumps({"type": "oauth-callback", "provider": "quickbooks", "ok": False, "error": "not configured"}))) or True
            state = secrets.token_urlsafe(16)
            _qb_states[state] = time.time()
            url = QB_AUTH + "?" + urllib.parse.urlencode({
                "client_id": cfg["clientId"], "response_type": "code", "scope": "com.intuit.quickbooks.accounting",
                "redirect_uri": qb_redirect_uri(h.headers), "state": state})
            h.send_response(302)
            h.send_header("Location", url)
            h.send_header("Content-Length", "0")
            h.end_headers()
            return True
        if sub == "/callback":
            ok, msg = True, "QuickBooks connected"
            try:
                if query.get("error"):
                    raise RuntimeError(query.get("error_description") or query["error"])
                if _qb_states.pop(query.get("state"), None) is None:
                    raise RuntimeError("Invalid or expired sign-in state. Please try again.")
                cfg = qb_cfg()
                cfg = qb_token_call(cfg, {"grant_type": "authorization_code", "code": query["code"], "redirect_uri": qb_redirect_uri(h.headers)})
                cfg["realmId"] = query.get("realmId")
                qb_save(cfg)
                try:
                    info = qb_api(f"companyinfo/{cfg['realmId']}")
                    cfg = qb_cfg()
                    cfg["company"] = info.get("CompanyInfo", {}).get("CompanyName", "")
                    qb_save(cfg)
                    msg = f"Connected to {cfg['company']}"
                except Exception:
                    pass
            except Exception as e:
                ok, msg = False, str(e)
            payload = json.dumps({"type": "oauth-callback", "provider": "quickbooks", "ok": ok, "error": None if ok else msg})
            return h.send_html(CALLBACK_HTML % ("Success" if ok else "Connection failed", html.escape(msg), payload)) or True
        if sub == "/disconnect" and h.command == "POST":
            cfg = qb_cfg()
            if cfg.get("refreshToken") and cfg.get("clientSecret"):
                try:
                    basic = base64.b64encode(f"{cfg['clientId']}:{cfg['clientSecret']}".encode()).decode()
                    http_request(QB_REVOKE, "POST", {"Authorization": "Basic " + basic, "Content-Type": "application/json", "Accept": "application/json"}, json.dumps({"token": cfg["refreshToken"]}))
                except Exception:
                    pass
            for k in ("accessToken", "refreshToken", "expiresAt", "realmId", "company"):
                cfg.pop(k, None)
            qb_save(cfg)
            return h.send_json(qb_status()) or True
        if sub == "/api" and h.command == "POST":
            b = h.json_body()
            return h.send_json(qb_api(b.get("path"), b.get("params"))) or True
    except Exception as e:
        h.send_json({"error": str(e)}, 400)
        return True
    return False
