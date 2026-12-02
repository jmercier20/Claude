"""
Ollama Studio storage: one SQLite file at data/studio.db, shared by every device.

  records(store, id, doc JSON, seq, deleted, blob_id)  - all documents (chats, notes, tasks, spaces…)
  blobs(id, mime, data)                                - original uploaded files
  search (FTS5)                                        - full-text index of titles and contents
  app_info(key, value)                                 - app id + "epoch" (changes after a restore)

API (used by public/js/db.js):
  GET    /data/changes?since=N      -> {seq, epoch, changes:[{store,id,seq,deleted,doc}]}
  PUT    /data/<store>/<id>         -> {seq}
  DELETE /data/<store>/<id>         -> {seq}
  DELETE /data/<store>              -> {seq}
  PUT    /data/blob/<id>            raw body
  GET    /data/blob/<id>            raw body
  GET    /api/search?q=&space=&stores=&limit=  -> {results:[{store,id,space,title,snippet,updated}]}
"""
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.parse

import config

DB_PATH = config.data_path("studio.db")
STORES = {"chats", "projects", "files", "meta", "spaces", "folders", "tags", "smartfolders", "notes", "tasks",
          "prompts", "assistants", "templates", "memories", "contacts", "meetings", "canvases", "activity"}
SEARCHABLE = {"chats", "projects", "files", "notes", "tasks", "prompts", "assistants", "templates", "contacts", "meetings", "canvases"}
lock = threading.RLock()
_conn = None
HAS_FTS = True


def conn():
    global _conn, HAS_FTS
    if _conn is None:
        _conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        try:
            os.chmod(DB_PATH, 0o600)  # private to you (Linux/macOS; Windows uses the folder permissions set by install.bat)
        except OSError:
            pass
        _conn.execute("PRAGMA journal_mode=WAL")
        _conn.execute("""CREATE TABLE IF NOT EXISTS records (
            store TEXT NOT NULL, id TEXT NOT NULL, doc TEXT, seq INTEGER NOT NULL, deleted INTEGER DEFAULT 0,
            blob_id TEXT, PRIMARY KEY (store, id))""")
        _conn.execute("CREATE INDEX IF NOT EXISTS records_seq ON records(seq)")
        _conn.execute("CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, mime TEXT, data BLOB)")
        _conn.execute("CREATE TABLE IF NOT EXISTS app_info (key TEXT PRIMARY KEY, value TEXT)")
        _conn.execute("INSERT OR IGNORE INTO app_info VALUES ('app', ?)", (config.APP_ID,))
        _conn.execute("INSERT OR IGNORE INTO app_info VALUES ('epoch', ?)", (secrets.token_hex(6),))
        try:
            _conn.execute("CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(store UNINDEXED, id UNINDEXED, space UNINDEXED, "
                          "updated UNINDEXED, title, body, tags, tokenize='unicode61 remove_diacritics 2')")
        except sqlite3.OperationalError:
            HAS_FTS = False
        _conn.commit()
        if HAS_FTS and not _conn.execute("SELECT 1 FROM search LIMIT 1").fetchone() and \
                _conn.execute("SELECT 1 FROM records WHERE deleted=0 LIMIT 1").fetchone():
            reindex(_conn)
    return _conn


def close():
    global _conn
    with lock:
        if _conn is not None:
            _conn.close()
            _conn = None


def info(key):
    with lock:
        row = conn().execute("SELECT value FROM app_info WHERE key=?", (key,)).fetchone()
        return row[0] if row else None


def next_seq(c):
    return (c.execute("SELECT COALESCE(MAX(seq), 0) FROM records").fetchone()[0] or 0) + 1


def gc_blob(c, blob_id):
    if blob_id and not c.execute("SELECT 1 FROM records WHERE store='files' AND deleted=0 AND blob_id=?", (blob_id,)).fetchone():
        c.execute("DELETE FROM blobs WHERE id=?", (blob_id,))


# ---------------------------------------------------------------- full-text index
def _text_of(store, doc):
    """(title, body) used for search."""
    if store == "chats":
        body = "\n".join(str(m.get("content", "")) for m in doc.get("messages", []) if isinstance(m, dict))
        return doc.get("title", ""), body
    if store == "projects":
        return doc.get("name", ""), f"{doc.get('description', '')}\n{doc.get('instructions', '')}"
    if store == "files":
        return doc.get("name", ""), doc.get("text", "") or ""
    if store == "notes":
        return doc.get("title", ""), doc.get("body", "")
    if store == "tasks":
        return doc.get("title", ""), doc.get("notes", "")
    if store in ("prompts", "templates"):
        return doc.get("title") or doc.get("name", ""), doc.get("body", "")
    if store == "assistants":
        return doc.get("name", ""), f"{doc.get('description', '')}\n{doc.get('instructions', '')}"
    if store == "contacts":
        return doc.get("name", ""), " ".join(str(doc.get(k, "")) for k in ("company", "email", "phone", "notes"))
    if store == "meetings":
        return doc.get("title", ""), f"{doc.get('summary', '')}\n{doc.get('transcript', '')}"
    if store == "canvases":
        return doc.get("title", ""), doc.get("content", "")
    return doc.get("title") or doc.get("name", ""), ""


def index_doc(c, store, rid, doc):
    if not HAS_FTS or store not in SEARCHABLE:
        return
    c.execute("DELETE FROM search WHERE store=? AND id=?", (store, rid))
    if doc is None:
        return
    title, body = _text_of(store, doc)
    c.execute("INSERT INTO search (store, id, space, updated, title, body, tags) VALUES (?,?,?,?,?,?,?)",
              (store, rid, doc.get("spaceId") or "personal", doc.get("updatedAt") or doc.get("createdAt") or 0,
               str(title)[:500], str(body)[:400000], " ".join(doc.get("tags") or [])))


def reindex(c):
    if not HAS_FTS:
        return
    c.execute("DELETE FROM search")
    for store, rid, doc in c.execute("SELECT store, id, doc FROM records WHERE deleted=0").fetchall():
        try:
            index_doc(c, store, rid, json.loads(doc))
        except Exception:
            pass
    c.commit()


def fts_query(q):
    """User text -> safe FTS5 query: every word must match (prefix match)."""
    words = re.findall(r"[\w'-]+", q, re.UNICODE)
    return " ".join('"%s"*' % w.replace('"', "") for w in words[:12])


def search(q, space=None, stores=None, limit=40):
    with lock:
        c = conn()
        args, where = [], []
        if space and space != "all":
            where.append("space = ?")
            args.append(space)
        if stores:
            where.append("store IN (%s)" % ",".join("?" * len(stores)))
            args += stores
        if HAS_FTS:
            fq = fts_query(q)
            if not fq:
                return []
            sql = ("SELECT store, id, space, updated, title, snippet(search, 5, '[[', ']]', ' … ', 14) FROM search "
                   f"WHERE search MATCH ? {'AND ' + ' AND '.join(where) if where else ''} ORDER BY bm25(search, 0, 0, 0, 0, 8.0, 1.0, 4.0) LIMIT ?")
            rows = c.execute(sql, [fq] + args + [limit]).fetchall()
        else:  # fallback without FTS5: plain substring search
            rows = []
            for store, rid, doc in c.execute("SELECT store, id, doc FROM records WHERE deleted=0").fetchall():
                if store not in SEARCHABLE or (stores and store not in stores):
                    continue
                d = json.loads(doc)
                if space and space != "all" and (d.get("spaceId") or "personal") != space:
                    continue
                title, body = _text_of(store, d)
                i = (title + "\n" + body).lower().find(q.lower())
                if i >= 0:
                    rows.append((store, rid, d.get("spaceId") or "personal", d.get("updatedAt", 0), title, (title + "\n" + body)[max(0, i - 60): i + 120]))
                if len(rows) >= limit:
                    break
        return [{"store": s, "id": i, "space": sp, "updated": u, "title": t, "snippet": sn} for s, i, sp, u, t, sn in rows]


# ---------------------------------------------------------------- server-side record helpers (used by other modules)
def put_record(store, rid, doc):
    with lock:
        c = conn()
        seq = next_seq(c)
        c.execute("INSERT OR REPLACE INTO records (store, id, doc, seq, deleted, blob_id) VALUES (?, ?, ?, ?, 0, ?)",
                  (store, rid, json.dumps(doc), seq, doc.get("blobId") if store == "files" else None))
        index_doc(c, store, rid, doc)
        c.commit()
        return seq


def get_record(store, rid):
    with lock:
        row = conn().execute("SELECT doc FROM records WHERE store=? AND id=? AND deleted=0", (store, rid)).fetchone()
        return json.loads(row[0]) if row else None


def all_records(store):
    with lock:
        return [json.loads(d) for (d,) in conn().execute("SELECT doc FROM records WHERE store=? AND deleted=0", (store,))]


def snapshot(dest_path):
    """Consistent copy of the database (safe while the app is running)."""
    with lock:
        dst = sqlite3.connect(dest_path)
        conn().backup(dst)
        dst.close()


def new_epoch():
    with lock:
        c = conn()
        c.execute("INSERT OR REPLACE INTO app_info VALUES ('epoch', ?)", (secrets.token_hex(6),))
        c.commit()


# ---------------------------------------------------------------- HTTP routing
def handle(h):
    """Route /data/* and /api/search. Returns True if handled."""
    path, _, qs = h.path.partition("?")
    query = dict(urllib.parse.parse_qsl(qs))
    if path == "/api/search" and h.command == "GET":
        stores = [s for s in query.get("stores", "").split(",") if s in SEARCHABLE] or None
        try:
            h.send_json({"results": search(query.get("q", ""), query.get("space"), stores, min(int(query.get("limit", 40)), 200)), "fts": HAS_FTS})
        except Exception as e:
            h.send_json({"error": f"Search failed: {e}"}, 400)
        return True
    if not path.startswith("/data/"):
        return False
    if h.command != "GET" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    parts = [urllib.parse.unquote(p) for p in path[len("/data/"):].split("/") if p]
    try:
        with lock:
            c = conn()
            # ---- change feed
            if parts == ["changes"] and h.command == "GET":
                since = int(query.get("since", 0) or 0)
                rows = c.execute("SELECT store, id, seq, deleted, doc FROM records WHERE seq > ? " + ("AND deleted=0 " if since == 0 else "") + "ORDER BY seq", (since,)).fetchall()
                seq = c.execute("SELECT COALESCE(MAX(seq), 0) FROM records").fetchone()[0]
                epoch = c.execute("SELECT value FROM app_info WHERE key='epoch'").fetchone()[0]
                h.send_json({"seq": seq, "epoch": epoch, "changes": [{"store": s, "id": i, "seq": q, "deleted": bool(d), "doc": json.loads(doc) if doc and not d else None} for s, i, q, d, doc in rows]})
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
                index_doc(c, store, parts[1], doc)
                c.commit()
                h.send_json({"seq": seq})
                return True
            if h.command == "DELETE":
                ids = [parts[1]] if len(parts) == 2 else [r[0] for r in c.execute("SELECT id FROM records WHERE store=? AND deleted=0", (store,))]
                seq = next_seq(c)
                for rid in ids:
                    old = c.execute("SELECT blob_id FROM records WHERE store=? AND id=?", (store, rid)).fetchone()
                    c.execute("INSERT OR REPLACE INTO records (store, id, doc, seq, deleted, blob_id) VALUES (?, ?, NULL, ?, 1, NULL)", (store, rid, seq))
                    index_doc(c, store, rid, None)
                    if store == "files" and old:
                        gc_blob(c, old[0])
                c.commit()
                h.send_json({"seq": seq})
                return True
        h.send_json({"error": "bad request"}, 400)
    except Exception as e:
        h.send_json({"error": str(e)}, 500)
    return True
