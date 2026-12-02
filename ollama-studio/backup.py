"""
Automatic backups of Ollama Studio's data/ folder.

* Daily backup (default 02:00 or the first time the app runs after that), kept for `keepDays` days (default 14).
* "Back up now", download, and restore from Settings -> Data.
* A safety backup is always made right before a restore.
* Backups are zip files in data/backups/:  studio.db (consistent snapshot) + integrations.json + other settings.
  The login password (auth.json) is not replaced by a restore, so you can't lock yourself out.

API:
  GET  /api/backups                    -> {backups:[{name,size,created,reason}], settings}
  POST /api/backups                    -> create now
  POST /api/backups/settings           {enabled, hour, keepDays}
  GET  /api/backups/download/<name>    -> zip file
  POST /api/backups/restore/<name>     -> restore an existing backup
  POST /api/backups/restore            raw zip body -> restore an uploaded backup
  POST /api/backups/delete/<name>
"""
import io
import json
import os
import re
import sqlite3
import tempfile
import threading
import time
import urllib.parse
import zipfile

import config
import storage

BACKUP_DIR = config.data_path("backups")
SETTINGS_PATH = config.data_path("backup.json")
DEFAULTS = {"enabled": True, "hour": 2, "keepDays": 14}
# files in data/ copied into a backup besides the database (never auth.json / setup code)
EXTRA_FILES = ["integrations.json", "connectors.json", "backup.json"]
NAME_RE = re.compile(r"^ollama-studio-backup-\d{8}-\d{6}-([a-z-]+)\.zip$")
_lock = threading.Lock()


def settings():
    try:
        with open(SETTINGS_PATH, encoding="utf-8") as f:
            return {**DEFAULTS, **json.load(f)}
    except Exception:
        return dict(DEFAULTS)


def save_settings(s):
    s = {"enabled": bool(s.get("enabled", True)), "hour": max(0, min(23, int(s.get("hour", 2)))), "keepDays": max(1, min(365, int(s.get("keepDays", 14))))}
    config.write_private(SETTINGS_PATH, json.dumps(s, indent=2))
    return s


def list_backups():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    out = []
    for n in sorted(os.listdir(BACKUP_DIR), reverse=True):
        m = NAME_RE.match(n)
        if m:
            p = os.path.join(BACKUP_DIR, n)
            out.append({"name": n, "size": os.path.getsize(p), "created": os.path.getmtime(p), "reason": m.group(1)})
    return out


def create(reason="manual"):
    with _lock:
        os.makedirs(BACKUP_DIR, exist_ok=True)
        name = f"ollama-studio-backup-{time.strftime('%Y%m%d-%H%M%S')}-{reason}.zip"
        path = os.path.join(BACKUP_DIR, name)
        with tempfile.TemporaryDirectory() as tmp:
            dbcopy = os.path.join(tmp, "studio.db")
            storage.snapshot(dbcopy)
            with zipfile.ZipFile(path + ".part", "w", zipfile.ZIP_DEFLATED) as z:
                z.write(dbcopy, "studio.db")
                for f in EXTRA_FILES:
                    p = os.path.join(config.DATA_DIR, f)
                    if os.path.isfile(p):
                        z.write(p, f)
                z.writestr("backup-info.json", json.dumps({"app": config.APP_ID, "version": config.VERSION, "created": time.time(), "reason": reason}))
        os.replace(path + ".part", path)
        try:
            os.chmod(path, 0o600)
        except Exception:
            pass
        prune()
        return name


def prune():
    keep = settings()["keepDays"]
    now = time.time()
    items = list_backups()
    for b in items:
        # automatic daily backups expire after keepDays; manual & safety backups are kept until 3x that
        limit = keep if b["reason"] == "daily" else keep * 3
        if now - b["created"] > limit * 86400:
            try:
                os.remove(os.path.join(BACKUP_DIR, b["name"]))
            except OSError:
                pass


def _validate_zip(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    names = set(z.namelist())
    if "studio.db" not in names:
        raise ValueError("This is not a Ollama Studio backup (studio.db missing).")
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "check.db")
        with open(p, "wb") as f:
            f.write(z.read("studio.db"))
        c = sqlite3.connect(p)
        try:
            row = c.execute("SELECT value FROM app_info WHERE key='app'").fetchone()
        except sqlite3.Error:
            row = None
        finally:
            c.close()
        if not row or row[0] != config.APP_ID:
            raise ValueError("This backup was not made by Ollama Studio, so it was not restored.")
    return z


def restore_bytes(data):
    z = _validate_zip(data)
    safety = create("before-restore")
    with storage.lock:
        storage.close()
        for suffix in ("", "-wal", "-shm"):
            try:
                os.remove(storage.DB_PATH + suffix)
            except OSError:
                pass
        with open(storage.DB_PATH, "wb") as f:
            f.write(z.read("studio.db"))
        for name in EXTRA_FILES:
            if name in z.namelist() and name != "backup.json":
                config.write_private(os.path.join(config.DATA_DIR, name), z.read(name).decode("utf-8"))
        storage.conn()
        storage.reindex(storage.conn())
        storage.new_epoch()  # tells every open browser to reload
    return safety


def restore_name(name):
    if not NAME_RE.match(name):
        raise ValueError("Unknown backup")
    with open(os.path.join(BACKUP_DIR, name), "rb") as f:
        return restore_bytes(f.read())


def scheduler():
    def loop():
        time.sleep(20)
        while True:
            try:
                s = settings()
                today = time.strftime("%Y%m%d")
                done = any(b["name"].startswith(f"ollama-studio-backup-{today}") and b["reason"] == "daily" for b in list_backups())
                if s["enabled"] and not done and time.localtime().tm_hour >= s["hour"]:
                    print("[backup] daily backup:", create("daily"))
            except Exception as e:
                print("[backup] failed:", e)
            time.sleep(600)
    threading.Thread(target=loop, daemon=True, name="backups").start()


def handle(h):
    path = h.path.partition("?")[0]
    if not path.startswith("/api/backups"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    sub = urllib.parse.unquote(path[len("/api/backups"):])
    try:
        if sub in ("", "/") and h.command == "GET":
            h.send_json({"backups": list_backups(), "settings": settings(), "folder": BACKUP_DIR})
        elif sub in ("", "/") and h.command == "POST":
            h.send_json({"ok": True, "name": create("manual")})
        elif sub == "/settings" and h.command == "POST":
            h.send_json({"ok": True, "settings": save_settings(h.json_body())})
        elif sub.startswith("/download/") and h.command == "GET":
            name = sub[len("/download/"):]
            if not NAME_RE.match(name):
                return h.send_json({"error": "Unknown backup"}, 404) or True
            with open(os.path.join(BACKUP_DIR, name), "rb") as f:
                data = f.read()
            h.send_response(200)
            h.send_header("Content-Type", "application/zip")
            h.send_header("Content-Disposition", f'attachment; filename="{name}"')
            h.send_header("Content-Length", str(len(data)))
            h.end_headers()
            h.wfile.write(data)
        elif sub == "/restore" and h.command == "POST":
            h.send_json({"ok": True, "safetyBackup": restore_bytes(h.read_body())})
        elif sub.startswith("/restore/") and h.command == "POST":
            h.send_json({"ok": True, "safetyBackup": restore_name(sub[len("/restore/"):])})
        elif sub.startswith("/delete/") and h.command == "POST":
            name = sub[len("/delete/"):]
            if not NAME_RE.match(name):
                return h.send_json({"error": "Unknown backup"}, 404) or True
            os.remove(os.path.join(BACKUP_DIR, name))
            h.send_json({"ok": True})
        else:
            h.send_json({"error": "not found"}, 404)
    except (ValueError, zipfile.BadZipFile) as e:
        h.send_json({"error": str(e) or "Not a valid backup file"}, 400)
    except Exception as e:
        h.send_json({"error": f"Backup error: {e}"}, 500)
    return True


if __name__ == "__main__":
    print(create("manual"))
