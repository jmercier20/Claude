"""
Shared storage so every browser/device sees the same projects, chats, files and settings.

SQLite database at ./data/studio.db
  records(store, id, doc JSON, seq, deleted)   - stores: chats, projects, files, meta
  blobs(id, mime, data)                        - original uploaded files

API (used by public/js/db.js):
  GET    /data/changes?since=N     -> {seq, changes:[{store,id,seq,deleted,doc}]}
  PUT    /data/<store>/<id>        -> {seq}
  DELETE /data/<store>/<id>        -> {seq}
  DELETE /data/<store>             -> {seq}
  PUT    /data/blob/<id>           raw body
  GET    /data/blob/<id>           raw body
"""
import json
import os
import sqlite3
import threading
import urllib.parse

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
DB_PATH = os.path.join(DATA_DIR, "studio.db")
STORES = {"chats", "projects", "files", "meta"}
_lock = threading.Lock()
_conn = None


def conn():
    global _conn
    if _conn is None:
        os.makedirs(DATA_DIR, exist_ok=True)
        _conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _conn.execute("PRAGMA journal_mode=WAL")
        _conn.execute("""CREATE TABLE IF NOT EXISTS records (
            store TEXT NOT NULL, id TEXT NOT NULL, doc TEXT, seq INTEGER NOT NULL, deleted INTEGER DEFAULT 0,
            blob_id TEXT, PRIMARY KEY (store, id))""")
        _conn.execute("CREATE INDEX IF NOT EXISTS records_seq ON records(seq)")
        _conn.execute("CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, mime TEXT, data BLOB)")
        _conn.commit()
    return _conn


def next_seq(c):
    return (c.execute("SELECT COALESCE(MAX(seq), 0) FROM records").fetchone()[0] or 0) + 1


def gc_blob(c, blob_id):
    if blob_id and not c.execute("SELECT 1 FROM records WHERE store='files' AND deleted=0 AND blob_id=?", (blob_id,)).fetchone():
        c.execute("DELETE FROM blobs WHERE id=?", (blob_id,))


def handle(h):
    """Route /data/* requests. Returns True if handled."""
    path, _, qs = h.path.partition("?")
    if not path.startswith("/data/"):
        return False
    if h.command != "GET" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    parts = [urllib.parse.unquote(p) for p in path[len("/data/"):].split("/") if p]
    try:
        with _lock:
            c = conn()
            # ---- change feed
            if parts == ["changes"] and h.command == "GET":
                since = int(dict(urllib.parse.parse_qsl(qs)).get("since", 0) or 0)
                rows = c.execute("SELECT store, id, seq, deleted, doc FROM records WHERE seq > ? " + ("AND deleted=0 " if since == 0 else "") + "ORDER BY seq", (since,)).fetchall()
                seq = c.execute("SELECT COALESCE(MAX(seq), 0) FROM records").fetchone()[0]
                h.send_json({"seq": seq, "changes": [{"store": s, "id": i, "seq": q, "deleted": bool(d), "doc": json.loads(doc) if doc and not d else None} for s, i, q, d, doc in rows]})
                return True
            # ---- blobs
            if parts[:1] == ["blob"] and len(parts) == 2:
                bid = parts[1]
                if h.command == "PUT":
                    body = h.read_body()
                    c.execute("INSERT OR REPLACE INTO blobs (id, mime, data) VALUES (?, ?, ?)", (bid, h.headers.get("Content-Type", "application/octet-stream"), sqlite3.Binary(body)))
                    c.commit()
                    h.send_json({"ok": True, "size": len(body)})
                    return True
                if h.command == "GET":
                    row = c.execute("SELECT mime, data FROM blobs WHERE id=?", (bid,)).fetchone()
                    if not row:
                        h.send_json({"error": "not found"}, 404)
                        return True
                    h.send_response(200)
                    h.send_header("Content-Type", row[0] or "application/octet-stream")
                    h.send_header("Content-Length", str(len(row[1])))
                    h.send_header("Cache-Control", "private, max-age=31536000, immutable")
                    h.end_headers()
                    h.wfile.write(row[1])
                    return True
            # ---- records
            if not parts or parts[0] not in STORES:
                h.send_json({"error": "unknown store"}, 404)
                return True
            store = parts[0]
            if len(parts) == 2 and h.command == "PUT":
                doc = json.loads(h.read_body() or b"{}")
                seq = next_seq(c)
                c.execute("INSERT OR REPLACE INTO records (store, id, doc, seq, deleted, blob_id) VALUES (?, ?, ?, ?, 0, ?)",
                          (store, parts[1], json.dumps(doc), seq, doc.get("blobId") if store == "files" else None))
                c.commit()
                h.send_json({"seq": seq})
                return True
            if h.command == "DELETE":
                ids = [parts[1]] if len(parts) == 2 else [r[0] for r in c.execute("SELECT id FROM records WHERE store=? AND deleted=0", (store,))]
                seq = next_seq(c)
                for rid in ids:
                    old = c.execute("SELECT blob_id FROM records WHERE store=? AND id=?", (store, rid)).fetchone()
                    c.execute("INSERT OR REPLACE INTO records (store, id, doc, seq, deleted, blob_id) VALUES (?, ?, NULL, ?, 1, NULL)", (store, rid, seq))
                    if store == "files" and old:
                        gc_blob(c, old[0])
                c.commit()
                h.send_json({"seq": seq})
                return True
        h.send_json({"error": "bad request"}, 400)
    except Exception as e:
        h.send_json({"error": str(e)}, 500)
    return True
