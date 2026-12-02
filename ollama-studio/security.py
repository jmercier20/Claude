"""
Security check-up for this PC, Ollama Studio and Fee Studio (read-only).

What it does
  * Tries what a stranger would try against each app: open the data without signing in, send forged requests,
    reach the app from the network instead of only from this PC, guess the read.ai webhook address.
  * Reads (never changes) Windows settings: open ports, firewall, Defender, updates, remote desktop, SMB1, UAC,
    network profile, Ollama's exposure, and what Tailscale publishes (serve / Funnel).
  * Checks that each app's data folder (database, passwords, connector secrets) is readable only by you.
It only ever looks at THIS computer (127.0.0.1, its own LAN / Tailscale addresses) and the two apps on it.
Nothing is changed unless you approve a fix in the app (only the data-folder permission fix is automatic).

Endpoints (signed in):
  GET  /integrations/security/report   latest report (+ "running" while a scan is in progress)
  POST /integrations/security/scan     start a scan
  GET  /integrations/security/config   targets and options (passwords are never returned)
  POST /integrations/security/config
  POST /integrations/security/fix      {"id": "...folder-perms"}  apply an approved fix
"""
import http.cookiejar
import json
import os
import platform
import re
import socket
import stat
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

import config

CFG_PATH = config.data_path("security.json")
_lock = threading.Lock()
_state = {"running": False, "progress": ""}
IS_WIN = os.name == "nt"
LEVELS = ("risk", "warn", "info", "ok")

RISKY_PORTS = {
    11434: ("Ollama", "anyone on your network could use your models and see their names"),
    3389: ("Remote Desktop", "remote control of this PC"), 445: ("Windows file sharing (SMB)", "shared folders"),
    139: ("NetBIOS", "old file sharing"), 5985: ("WinRM", "remote PowerShell"), 5986: ("WinRM (https)", "remote PowerShell"),
    22: ("SSH", "remote command line"), 5900: ("VNC", "remote screen"), 21: ("FTP", "unencrypted file transfer"),
    23: ("Telnet", "unencrypted remote login"), 3306: ("MySQL", "database"), 5432: ("PostgreSQL", "database"),
    6379: ("Redis", "database without password by default"), 27017: ("MongoDB", "database"),
}


# ---------------------------------------------------------------- settings
def default_fee_dirs():
    here = os.path.dirname(config.BASE_DIR)
    return [os.path.join(here, "ollama-studio-fee"), r"C:\Apps\FeeStudio\ollama-studio-fee", os.path.expanduser("~/FeeStudio/ollama-studio-fee")]


def load_cfg():
    try:
        with open(CFG_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
    cfg.setdefault("feeUrl", "http://127.0.0.1:9100")
    cfg.setdefault("feeDir", next((d for d in default_fee_dirs() if os.path.isdir(d)), ""))
    cfg.setdefault("feePassword", "")
    cfg.setdefault("studioPassword", "")
    cfg.setdefault("lockoutTest", False)
    cfg.setdefault("monthly", True)
    cfg.setdefault("reports", [])
    return cfg


def save_cfg(cfg):
    config.write_private(CFG_PATH, json.dumps(cfg, indent=1))


# ---------------------------------------------------------------- helpers
def run(cmd, timeout=20):
    """Run a command, return stdout text or None (never raises)."""
    try:
        kw = {"creationflags": 0x08000000} if IS_WIN else {}  # CREATE_NO_WINDOW: no console flashing
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, errors="replace", **kw)
        return r.stdout if r.returncode == 0 or r.stdout else None
    except Exception:
        return None


def ps(script, timeout=30):
    """Run PowerShell and parse JSON output (Windows only)."""
    if not IS_WIN:
        return None
    out = run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", f"{script} | ConvertTo-Json -Compress -Depth 4"], timeout)
    try:
        return json.loads(out) if out and out.strip() else None
    except ValueError:
        return None


def fetch(url, method="GET", data=None, headers=None, opener=None, timeout=6):
    """-> (status, headers dict, body text) ; status 0 = no connection."""
    req = urllib.request.Request(url, data=data.encode() if isinstance(data, str) else data, method=method, headers=headers or {})
    try:
        with (opener or _no_redirect).open(req, timeout=timeout) as r:
            return r.status, dict(r.headers), r.read(200000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read(20000).decode("utf-8", "replace")
    except Exception:
        return 0, {}, ""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_no_redirect = urllib.request.build_opener(_NoRedirect)


def can_connect(host, port, timeout=1.5):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except Exception:
        return False


def local_addresses():
    """This PC's own LAN and Tailscale addresses (used to test 'reachable from the network?')."""
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no packet is sent; just picks the outgoing interface
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except Exception:
        pass
    ts = (run(["tailscale", "ip", "-4"], 8) or "").split()
    lan = sorted(i for i in ips if not i.startswith("127.") and i not in ts)
    return lan, ts[:1]


def listening_ports():
    """-> list of {port, addr, pid, proc} for TCP ports in LISTEN state."""
    out, res = [], []
    if IS_WIN:
        txt = run(["netstat", "-ano", "-p", "TCP"]) or ""
        txt += run(["netstat", "-ano", "-p", "TCPv6"]) or ""
        procs = {}
        for line in (run(["tasklist", "/fo", "csv", "/nh"]) or "").splitlines():
            p = [x.strip('"') for x in line.split('","')]
            if len(p) > 1:
                procs[p[1]] = p[0].strip('"')
        for line in txt.splitlines():
            m = re.match(r"\s*TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)", line)
            if m:
                res.append({"addr": m.group(1).strip("[]"), "port": int(m.group(2)), "pid": m.group(3), "proc": procs.get(m.group(3), "")})
    else:
        txt = run(["ss", "-ltnpH"]) or ""
        for line in txt.splitlines():
            p = line.split()
            if len(p) >= 4:
                addr, _, port = p[3].rpartition(":")
                proc = re.search(r'"([^"]+)"', line)
                if port.isdigit():
                    res.append({"addr": addr.strip("[]"), "port": int(port), "pid": "", "proc": proc.group(1) if proc else ""})
        if not txt:
            for line in (run(["netstat", "-an"]) or "").splitlines():
                m = re.search(r"tcp\S*\s+\S+\s+\S+\s+(\S+)[.:](\d+)\s+\S+\s+LISTEN", line)
                if m:
                    res.append({"addr": m.group(1), "port": int(m.group(2)), "pid": "", "proc": ""})
    seen = set()
    for r in res:
        k = (r["addr"], r["port"])
        if k not in seen:
            seen.add(k)
            out.append(r)
    return sorted(out, key=lambda r: r["port"])


def is_public_bind(addr):
    return addr in ("0.0.0.0", "::", "*", "") or not (addr.startswith("127.") or addr == "::1" or addr == "localhost")


# ---------------------------------------------------------------- report building
class Report:
    def __init__(self):
        self.sections = []

    def section(self, sid, title, desc=""):
        s = {"id": sid, "title": title, "desc": desc, "findings": []}
        self.sections.append(s)
        return s

    @staticmethod
    def add(sec, fid, level, title, detail="", fix="", cmd="", autofix=False):
        sec["findings"].append({"id": f"{sec['id']}.{fid}", "level": level, "title": title, "detail": detail, "fix": fix, "cmd": cmd, "autofix": autofix})


def _progress(msg):
    _state["progress"] = msg


# ---------------------------------------------------------------- app checks
def check_app(rep, sid, name, base, password, header, data_dir, lockout, lan, ts):
    sec = rep.section(sid, name, base)
    add = lambda *a, **k: Report.add(sec, *a, **k)
    st, hd, body = fetch(base + "/login")
    if st == 0:
        add("up", "info", f"{name} is not running", f"Nothing answered at {base}. The checks for this app were skipped.", "Start it and run the scan again.")
        return
    port = int(base.rsplit(":", 1)[1].split("/")[0]) if re.search(r":\d+", base) else 80
    add("up", "ok", f"{name} is running", f"Answered at {base}.")

    # 1. everything private needs a sign-in
    leaks = []
    for path in ("/data/changes?since=0", "/api/search?q=a", "/integrations/readai/config", "/integrations/telegram/config", "/integrations/security/report", "/stt/status", "/ollama/api/tags", "/data/blob/x"):
        s, _, b = fetch(base + path)
        if s == 200:
            leaks.append(path)
    s, h2, _ = fetch(base + "/", headers={"Accept": "text/html"})
    if leaks:
        add("auth", "risk", "Some data can be read without signing in", "Open without a password: " + ", ".join(leaks), "Update the app (git pull) and restart it. If it persists, tell me which paths are listed.")
    else:
        add("auth", "ok", "Your data needs a sign-in", "Chats, files, search, settings and the model proxy all refused a visitor without a session.")

    # 2. forged requests from other websites (CSRF): writes without the app's own header must be refused
    s, _, _ = fetch(base + "/data/notes/csrf-probe", method="PUT", data="{}", headers={"Content-Type": "text/plain"})
    if s in (401, 403):
        add("csrf", "ok", "Other websites can't change your data", "A write request without the app's private header was refused.")
    else:
        add("csrf", "risk", "A forged write request was accepted", f"Status {s}.", "Update the app and restart it.")

    # 3. security headers
    missing = [k for k in ("X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy") if k.lower() not in {x.lower() for x in hd}]
    add("headers", "warn" if missing else "ok", "Browser protection headers" + (" missing: " + ", ".join(missing) if missing else " are set"),
        "These stop other sites from framing the app or sniffing file types.", "Update the app (git pull)." if missing else "")

    # 4. only reachable from this PC (Tailscale serve publishes it safely); not directly from the network
    open_on = [ip for ip in lan + ts if can_connect(ip, port)]
    if open_on:
        add("bind", "risk", f"{name} can be reached directly from the network", f"Port {port} answered on {', '.join(open_on)}. Anyone on that network can try to sign in, without HTTPS.",
            "Start it without BIND=0.0.0.0 (the default listens on this PC only) and use 'tailscale serve' for other devices.")
    else:
        add("bind", "ok", "Only reachable from this PC (and through Tailscale serve)", f"Port {port} did not answer on {', '.join(lan + ts) or 'other addresses'}.")

    # 5. read.ai webhook can't be guessed
    s, _, _ = fetch(base + "/hooks/readai/not-the-real-token", method="POST", data="{}", headers={"Content-Type": "application/json"})
    if s in (404, 401, 403):
        add("hook", "ok", "Webhook address can't be guessed", "A made-up read.ai webhook address was refused.")
    elif s == 200:
        add("hook", "risk", "Webhook accepted a made-up address", "", "Update the app.")

    # 6. signed-in checks (only with the password you saved)
    if password:
        cj = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj), _NoRedirect)
        s, hdrs, b = fetch(base + "/auth/login", "POST", json.dumps({"password": password}), {"Content-Type": "application/json", "X-OS-Client": "1", "X-Fee-Client": "1"}, op)
        if s == 200:
            cookie = next((v for k, v in hdrs.items() if k.lower() == "set-cookie"), "")
            flags = [f for f in ("HttpOnly", "SameSite") if f.lower() not in cookie.lower()]
            add("cookie", "warn" if flags else "ok", "Sign-in cookie is protected" if not flags else "Sign-in cookie missing " + ", ".join(flags),
                "HttpOnly stops scripts reading it; SameSite stops other sites using it.")
            s2, _, _ = fetch(base + "/data/notes/csrf-probe", "PUT", "{}", {"Content-Type": "application/json"}, op)
            add("csrf2", "ok" if s2 == 403 else "risk", "Even when signed in, forged writes are refused" if s2 == 403 else "Signed-in forged write was accepted",
                "Another website can't use your open session to change data." if s2 == 403 else f"Status {s2}.", "" if s2 == 403 else "Update the app.")
            strength = []
            if len(password) < 12:
                strength.append("shorter than 12 characters")
            if password.lower() == password or not re.search(r"\d", password):
                strength.append("no mix of upper/lower case and digits")
            add("pw", "warn" if strength else "ok", "Password strength" + (": " + ", ".join(strength) if strength else " is good"),
                "Used on every device that opens the app.", "Change it in Settings → Security (12+ characters, a passphrase is easiest)." if strength else "")
            op.open(urllib.request.Request(base + "/auth/logout", data=b"{}", method="POST", headers={"X-OS-Client": "1", "X-Fee-Client": "1", "Content-Type": "application/json"}), timeout=5)
        else:
            add("cookie", "info", "Couldn't sign in with the saved password", f"Status {s}. Signed-in checks were skipped.", "Check the password in Security → Settings.")
    else:
        add("signedin", "info", "Signed-in checks skipped", "Save this app's password in Security → Settings to also check the sign-in cookie, forged signed-in requests and password strength.")

    # 7. brute-force protection (optional: briefly locks sign-in from this PC)
    if lockout:
        hdr = {"Content-Type": "application/json", "X-OS-Client": "1", "X-Fee-Client": "1"}
        bad = json.dumps({"password": "wrong-password-probe"})
        codes = [fetch(base + "/auth/login", "POST", bad, hdr)[0] for _ in range(10)]
        add("lockout", "ok" if 429 in codes else "risk", "Password guessing is slowed down" if 429 in codes else "No limit on wrong passwords",
            "After a few wrong passwords the app blocks further tries for 5 minutes (this PC is now blocked for 5 minutes too)." if 429 in codes else f"10 wrong passwords in a row were all answered ({set(codes)}).",
            "" if 429 in codes else "Update the app.")
        # A guesser could pretend to come from a different address on every try (fake X-Forwarded-For header).
        codes = [fetch(base + "/auth/login", "POST", bad, {**hdr, "X-Forwarded-For": f"203.0.113.{i + 1}"})[0] for i in range(40)]
        add("lockout-bypass", "ok" if 429 in codes else "risk", "The guessing limit can't be dodged" if 429 in codes else "The guessing limit can be dodged",
            "Faking a different address on each try still gets blocked." if 429 in codes else "By faking a different address on every try (X-Forwarded-For header), 40 wrong passwords were all checked. Someone who can reach the app could keep guessing.",
            "" if 429 in codes else "Update the app: Ollama Studio includes the fix since December 2026. For Fee Studio, apply the same fix (auth.py: client_ip and the overall limit), then restart it.")

    # 8. data folder permissions
    check_folder(sec, data_dir, name)


def check_folder(sec, data_dir, name):
    add = lambda *a, **k: Report.add(sec, *a, **k)
    if not data_dir or not os.path.isdir(data_dir):
        add("perms", "info", "Data folder not checked", f"Folder not found{': ' + data_dir if data_dir else ''}.", "Set the folder in Security → Settings to check it.")
        return
    secrets = [f for f in ("auth.json", "integrations.json", "readai.json", "telegram.json", "security.json", "studio.db") if os.path.exists(os.path.join(data_dir, f))]
    if IS_WIN:
        out = run(["icacls", data_dir]) or ""
        broad = [g for g in ("Everyone", "BUILTIN\\Users", "Authenticated Users", "NT AUTHORITY\\Authenticated Users") if re.search(re.escape(g) + r":\S*\((?:[^)]*)(F|M|R|RX|W)\)", out, re.I)]
        if broad:
            add("perms", "warn", "Data folder can be opened by other Windows accounts", f"{data_dir} grants access to: {', '.join(broad)}. It holds your database and {', '.join(secrets) or 'settings'}.",
                "Restrict it to your account (one click below), or run the command as yourself.", f'icacls "{data_dir}" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F" "SYSTEM:(OI)(CI)F"', autofix=True)
        else:
            add("perms", "ok", "Data folder is private to your account", data_dir)
    elif not (os.stat(data_dir).st_mode & (stat.S_IRWXG | stat.S_IRWXO)):
        add("perms", "ok", "Data folder is private to your user", f"{data_dir} (other users can't open the folder, so nothing inside is reachable)")
    else:
        bad = []
        for root in [data_dir] + [os.path.join(data_dir, f) for f in secrets]:
            mode = os.stat(root).st_mode
            if mode & (stat.S_IRWXG | stat.S_IRWXO):
                bad.append(os.path.basename(root) or root)
        if bad:
            add("perms", "warn", "Data files readable by other users", "Group/other permissions on: " + ", ".join(bad), "Restrict to your user (one click below).", f'chmod -R go-rwx "{data_dir}"', autofix=True)
        else:
            add("perms", "ok", "Data folder is private to your user", data_dir)


# ---------------------------------------------------------------- PC checks
def check_pc(rep, lan, ts, app_ports):
    sec = rep.section("pc", "This PC", f"{platform.system()} {platform.release()} · {socket.gethostname()}")
    add = lambda *a, **k: Report.add(sec, *a, **k)
    ports = listening_ports()
    exposed = [p for p in ports if is_public_bind(p["addr"])]
    risky = [p for p in exposed if p["port"] in RISKY_PORTS]
    for p in risky:
        what, why = RISKY_PORTS[p["port"]]
        reach = [ip for ip in lan + ts if can_connect(ip, p["port"])]
        if p["port"] == 11434:
            continue  # reported separately below
        add(f"port{p['port']}", "warn" if reach else "info", f"{what} is open to the network (port {p['port']})", f"Listening on {p['addr']}{' · ' + p['proc'] if p['proc'] else ''}: {why}." + (f" Reachable on {', '.join(reach)}." if reach else " The firewall seems to block it from outside."),
            "Turn it off if you don't use it, or make sure the firewall only allows trusted devices.")
    others = [p for p in exposed if p["port"] not in RISKY_PORTS and p["port"] not in app_ports and p["port"] < 49152]
    if others:
        add("ports", "info", f"{len(others)} other program(s) accept network connections", "; ".join(f"{p['port']}{' (' + p['proc'] + ')' if p['proc'] else ''}" for p in others[:25]),
            "Normal for many apps (Tailscale, printers, sync tools). Check any name you don't recognise.")
    add("portscan", "ok", f"{len(ports)} listening ports reviewed", f"{len(exposed)} accept connections from the network.")

    # Ollama exposure
    ol = [p for p in ports if p["port"] == 11434]
    reach = [ip for ip in lan + ts if can_connect(ip, 11434)]
    if reach:
        add("ollama", "risk", "Ollama is reachable from the network", f"Port 11434 answered on {', '.join(reach)}. Ollama has no password: anyone on that network can use, download or delete your models.",
            "Remove the OLLAMA_HOST=0.0.0.0 setting (Windows: Settings → System → About → Advanced system settings → Environment Variables), then quit and restart Ollama. Your apps reach it through their own proxy, so they keep working.")
    elif ol:
        add("ollama", "ok", "Ollama only listens on this PC", "Your apps reach it through their own signed-in proxy.")
    else:
        add("ollama", "info", "Ollama isn't running", "Couldn't check how it's exposed.")
    if os.environ.get("OLLAMA_ORIGINS", "").strip() == "*":
        add("origins", "warn", "OLLAMA_ORIGINS is set to *", "Any website you visit could talk to your local Ollama.", "Remove OLLAMA_ORIGINS (the apps don't need it) and restart Ollama.")

    # Tailscale
    tsj = run(["tailscale", "serve", "status", "--json"], 10)
    fun = run(["tailscale", "funnel", "status", "--json"], 10)
    if tsj is None and fun is None:
        add("tailscale", "info", "Tailscale not found", "Couldn't read what Tailscale publishes.")
    else:
        try:
            cfg = json.loads(tsj or fun or "{}")
        except ValueError:
            cfg = {}
        web = cfg.get("Web") or {}
        allow = cfg.get("AllowFunnel") or {}
        pub, priv = [], []
        for hostport, v in web.items():
            for path, h in (v.get("Handlers") or {}).items():
                entry = f"https://{hostport}{path} → {h.get('Proxy') or h.get('Path') or h.get('Text', '')}"
                (pub if allow.get(hostport) else priv).append((entry, path))
        if priv:
            add("tsserve", "ok", f"Tailscale shares {len(priv)} address(es) privately", "; ".join(e for e, _ in priv) + ". Only devices signed in to your tailnet can open them, with HTTPS.")
        for e, path in pub:
            if path.startswith("/hooks/readai"):
                add("funnel-readai", "ok", "Funnel publishes only the read.ai webhook", e + ". It is protected by its secret address.")
            else:
                add("funnel", "risk", "Funnel publishes an app to the whole internet", e + ". Anyone can reach its sign-in page.",
                    "Unless you meant to: tailscale funnel --https=<port> off (replace <port>). Use 'tailscale serve' for private access.")
        if not web:
            add("tsserve", "info", "Tailscale publishes nothing right now", "")

    if not IS_WIN:
        add("winonly", "info", "Windows checks skipped", "Firewall, Defender, updates and remote-desktop checks run on Windows.")
        return

    # Firewall
    out = run(["netsh", "advfirewall", "show", "allprofiles", "state"]) or ""
    states = re.findall(r"State\s+(ON|OFF)", out, re.I)
    if not states:
        add("fw", "info", "Couldn't read the firewall state", "")
    elif all(s.upper() == "ON" for s in states):
        add("fw", "ok", "Windows Firewall is on", "All profiles (domain, private, public).")
    else:
        add("fw", "risk", "Windows Firewall is off for some networks", out.strip()[:400], "Turn it back on: Windows Security → Firewall & network protection.", "netsh advfirewall set allprofiles state on  (run as administrator)")

    # Defender
    mp = ps("Get-MpComputerStatus | Select-Object AntivirusEnabled,RealTimeProtectionEnabled,AntivirusSignatureAge,QuickScanAge")
    if mp:
        problems = [k for k in ("AntivirusEnabled", "RealTimeProtectionEnabled") if mp.get(k) is False]
        age = mp.get("AntivirusSignatureAge")
        if problems:
            add("av", "risk", "Microsoft Defender protection is off", ", ".join(problems), "Windows Security → Virus & threat protection → turn on real-time protection (unless another antivirus is installed).")
        elif isinstance(age, int) and age > 7:
            add("av", "warn", f"Antivirus definitions are {age} days old", "", "Windows Security → Virus & threat protection → Check for updates.")
        else:
            add("av", "ok", "Microsoft Defender is on and up to date", f"Definitions {age} day(s) old." if age is not None else "")
    else:
        add("av", "info", "Couldn't read Defender status", "Another antivirus may be installed, which is fine.")

    # Updates
    hf = ps("Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn | Select-Object -Last 1 @{n='d';e={$_.InstalledOn.ToString('yyyy-MM-dd')}}")
    if hf and hf.get("d"):
        days = (time.time() - time.mktime(time.strptime(hf["d"], "%Y-%m-%d"))) / 86400
        add("updates", "warn" if days > 45 else "ok", f"Last Windows update installed {int(days)} days ago", hf["d"], "Settings → Windows Update → Check for updates." if days > 45 else "")
    else:
        add("updates", "info", "Couldn't read Windows Update history", "")

    # Remote Desktop, SMB1, UAC, network profile
    rdp = ps("(Get-ItemProperty 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server').fDenyTSConnections")
    if rdp == 0:
        add("rdp", "warn", "Remote Desktop is turned on", "Anyone who can reach this PC can try to log in to Windows remotely.", "If you don't use it: Settings → System → Remote Desktop → Off. If you do, keep it reachable only through Tailscale.")
    elif rdp == 1:
        add("rdp", "ok", "Remote Desktop is off", "")
    smb1 = ps("(Get-SmbServerConfiguration).EnableSMB1Protocol")
    if smb1 is True:
        add("smb1", "risk", "SMB1 (very old file sharing) is on", "SMB1 was used by WannaCry and similar attacks.", "Turn it off (as administrator):", "Set-SmbServerConfiguration -EnableSMB1Protocol $false")
    elif smb1 is False:
        add("smb1", "ok", "SMB1 is off", "")
    uac = ps("(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').EnableLUA")
    if uac == 0:
        add("uac", "risk", "User Account Control is off", "Programs can change the system without asking.", "Control Panel → User Accounts → Change User Account Control settings → default level, then restart.")
    elif uac == 1:
        add("uac", "ok", "User Account Control is on", "")
    prof = ps("Get-NetConnectionProfile | Select-Object Name,NetworkCategory")
    if prof:
        items = prof if isinstance(prof, list) else [prof]
        cats = {1: "Private", 0: "Public", 2: "Domain"}
        pub = [p.get("Name") for p in items if cats.get(p.get("NetworkCategory"), p.get("NetworkCategory")) in ("Private",)]
        add("netprof", "info", "Network profile: " + ", ".join(f"{p.get('Name')} = {cats.get(p.get('NetworkCategory'), p.get('NetworkCategory'))}" for p in items),
            "'Public' is safest on networks you don't control (cafés, hotels); 'Private' allows sharing with devices at home.")
    bl = ps("Get-BitLockerVolume -MountPoint $env:SystemDrive | Select-Object ProtectionStatus")
    if bl and bl.get("ProtectionStatus") in (1, "On"):
        add("bitlocker", "ok", "Disk encryption (BitLocker) is on", "If the PC is stolen, your data can't be read.")
    elif bl:
        add("bitlocker", "warn", "Disk encryption is off", "If this PC is lost or stolen, its files (including both apps' data) can be read.", "Settings → Privacy & security → Device encryption (or BitLocker on Pro editions).")
    else:
        add("bitlocker", "info", "Disk encryption not checked", "Needs administrator rights to read. You can check in Settings → Privacy & security → Device encryption.")


# ---------------------------------------------------------------- scan
def scan(cfg=None):
    cfg = cfg or load_cfg()
    t0 = time.time()
    rep = Report()
    _progress("Finding this PC's network addresses…")
    lan, ts = local_addresses()
    me = f"http://127.0.0.1:{config.PORT}"
    _progress("Checking Ollama Studio…")
    check_app(rep, "studio", config.APP_NAME, me, cfg.get("studioPassword"), "X-OS-Client", config.DATA_DIR, cfg.get("lockoutTest"), lan, ts)
    fee_port = None
    if cfg.get("feeUrl"):
        _progress("Checking Fee Studio…")
        base = cfg["feeUrl"].rstrip("/")
        if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", base):
            rep.section("fee", "Fee Studio", base)["findings"].append({"id": "fee.scope", "level": "info", "title": "Not checked: only apps on this PC can be tested", "detail": base, "fix": "Use http://127.0.0.1:<port>.", "cmd": "", "autofix": False})
        else:
            fee_port = int(base.rsplit(":", 1)[1]) if base.count(":") > 1 else 80
            check_app(rep, "fee", "Fee Studio", base, cfg.get("feePassword"), "X-Fee-Client", cfg.get("feeDir") and os.path.join(cfg["feeDir"], "data"), cfg.get("lockoutTest"), lan, ts)
    _progress("Checking this PC…")
    check_pc(rep, lan, ts, {config.PORT, fee_port, 11434})
    counts = {l: sum(1 for s in rep.sections for f in s["findings"] if f["level"] == l) for l in LEVELS}
    return {"at": int(time.time() * 1000), "secs": round(time.time() - t0, 1), "host": socket.gethostname(), "os": f"{platform.system()} {platform.release()}",
            "lan": lan, "tailscale": ts, "counts": counts, "sections": rep.sections}


def _scan_thread():
    try:
        rep = scan()
        with _lock:
            cfg = load_cfg()
            cfg["reports"] = ([rep] + cfg.get("reports", []))[:12]
            save_cfg(cfg)
    except Exception as e:
        with _lock:
            cfg = load_cfg()
            cfg["lastError"] = str(e)
            save_cfg(cfg)
    finally:
        _state["running"] = False
        _state["progress"] = ""


def start_scan():
    if _state["running"]:
        return False
    _state["running"] = True
    threading.Thread(target=_scan_thread, name="security-scan", daemon=True).start()
    return True


def scheduler():
    """Monthly automatic check-up (if enabled)."""
    def loop():
        time.sleep(120)
        while True:
            try:
                cfg = load_cfg()
                last = (cfg.get("reports") or [{}])[0].get("at", 0)
                if cfg.get("monthly") and time.time() * 1000 - last > 30 * 864e5:
                    start_scan()
            except Exception:
                pass
            time.sleep(6 * 3600)
    threading.Thread(target=loop, name="security-monthly", daemon=True).start()


def apply_fix(fid):
    """Only the data-folder permission fix is applied automatically (after the user approves it in the app)."""
    cfg = load_cfg()
    target = {"studio.perms": config.DATA_DIR, "fee.perms": cfg.get("feeDir") and os.path.join(cfg["feeDir"], "data")}.get(fid)
    if not target or not os.path.isdir(target):
        raise ValueError("This fix can't be applied automatically.")
    if IS_WIN:
        user = os.environ.get("USERNAME") or ""
        r = subprocess.run(["icacls", target, "/inheritance:r", "/grant:r", f"{user}:(OI)(CI)F", "SYSTEM:(OI)(CI)F"], capture_output=True, text=True, creationflags=0x08000000)
        if r.returncode:
            raise RuntimeError(r.stderr or r.stdout)
    else:
        for root, dirs, files in os.walk(target):
            for n in [root] + [os.path.join(root, f) for f in files]:
                os.chmod(n, os.stat(n).st_mode & ~(stat.S_IRWXG | stat.S_IRWXO))
    return target


# ---------------------------------------------------------------- HTTP
def handle(h):
    path = h.path.split("?", 1)[0]
    if not path.startswith("/integrations/security/"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    sub = path[len("/integrations/security/"):]
    try:
        if sub == "report":
            cfg = load_cfg()
            h.send_json({"running": _state["running"], "progress": _state["progress"], "report": (cfg.get("reports") or [None])[0],
                         "history": [{"at": r["at"], "counts": r["counts"]} for r in cfg.get("reports", [])], "error": cfg.get("lastError", "")})
        elif sub == "scan" and h.command == "POST":
            h.send_json({"started": start_scan(), "running": True})
        elif sub == "config" and h.command == "GET":
            cfg = load_cfg()
            h.send_json({"feeUrl": cfg["feeUrl"], "feeDir": cfg["feeDir"], "hasFeePassword": bool(cfg["feePassword"]), "hasStudioPassword": bool(cfg["studioPassword"]),
                         "lockoutTest": cfg["lockoutTest"], "monthly": cfg["monthly"], "suggestDirs": [d for d in default_fee_dirs() if os.path.isdir(d)]})
        elif sub == "config" and h.command == "POST":
            b = h.json_body()
            with _lock:
                cfg = load_cfg()
                for k in ("feeUrl", "feeDir", "lockoutTest", "monthly"):
                    if k in b:
                        cfg[k] = b[k]
                for k in ("feePassword", "studioPassword"):
                    if b.get(k) is not None:
                        cfg[k] = b[k]
                save_cfg(cfg)
            h.send_json({"ok": True})
        elif sub == "fix" and h.command == "POST":
            h.send_json({"ok": True, "folder": apply_fix(h.json_body().get("id"))})
        else:
            h.send_json({"error": "not found"}, 404)
    except Exception as e:
        h.send_json({"error": str(e)}, 400)
    return True
