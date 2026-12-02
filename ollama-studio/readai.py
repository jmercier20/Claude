"""
read.ai connector: receive meeting reports by webhook and file them as Meetings.

How it works
  1. In Ollama Studio → Connectors → read.ai → Set up, copy the webhook URL (it contains a secret token).
  2. In read.ai (Pro plan or higher) → Integrations / Webhooks, add that URL. read.ai then POSTs a JSON report
     when each meeting ends (summary, action items, topics, chapters, transcript…).
  3. Each report becomes a record in the "meetings" store, filed into a space/folder/tags by your rules,
     and it shows up on the Meetings page on every device.

Endpoints
  POST /hooks/readai/<token>              public (no login), token-checked; optional X-Read-Signature HMAC check
  GET  /integrations/readai/config        -> settings (token, rules, default space…)
  POST /integrations/readai/config        save settings
  POST /integrations/readai/rotate        new token (old URL stops working)
  POST /integrations/readai/import        same parser as the webhook, for pasted/uploaded JSON or text (signed in)

read.ai's payload is parsed defensively: every field is optional and several shapes are accepted, so small
changes on read.ai's side don't break imports. The raw payload is kept on the record for reference.
"""
import base64
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from datetime import datetime, timezone

import config
import storage

STORE_PATH = config.data_path("readai.json")
_lock = threading.Lock()


# ---------------------------------------------------------------- settings
def load_cfg():
    try:
        with open(STORE_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
    if not cfg.get("token"):
        cfg["token"] = secrets.token_urlsafe(24)
        save_cfg(cfg)
    cfg.setdefault("defaultSpace", "business")
    cfg.setdefault("rules", [])
    cfg.setdefault("autoTasks", False)
    cfg.setdefault("secret", "")
    cfg.setdefault("received", 0)
    return cfg


def save_cfg(cfg):
    config.write_private(STORE_PATH, json.dumps(cfg, indent=2))


# ---------------------------------------------------------------- parsing
def _ts(v):
    """Unix seconds / milliseconds / ISO string -> epoch milliseconds (int) or None."""
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)):
        return int(v if v > 1e11 else v * 1000)
    try:
        s = str(v).strip()
        if re.fullmatch(r"\d+(\.\d+)?", s):
            return _ts(float(s))
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return None


def _text(v):
    if v is None:
        return ""
    if isinstance(v, str):
        return v.strip()
    if isinstance(v, dict):
        for k in ("text", "description", "summary", "content", "title", "name", "value"):
            if isinstance(v.get(k), str) and v[k].strip():
                return v[k].strip()
        return ""
    return str(v).strip()


def _list_of_text(v):
    if not v:
        return []
    if isinstance(v, str):
        return [l.strip(" -•*\t") for l in v.splitlines() if l.strip(" -•*\t")]
    if isinstance(v, list):
        return [t for t in (_text(x) for x in v) if t]
    return []


def _person(p):
    if isinstance(p, str):
        m = re.match(r"\s*(.*?)\s*<([^>]+)>\s*$", p)
        return {"name": m.group(1) or m.group(2), "email": m.group(2)} if m else ({"name": p.strip(), "email": p.strip()} if "@" in p else {"name": p.strip(), "email": ""})
    if isinstance(p, dict):
        return {"name": str(p.get("name") or p.get("display_name") or p.get("email") or "").strip(), "email": str(p.get("email") or "").strip()}
    return {"name": "", "email": ""}


def _transcript(v):
    """-> list of {speaker, start(ms or None), text}. Accepts read.ai blocks, generic lists, or plain text."""
    if not v:
        return []
    if isinstance(v, dict):
        for k in ("speaker_blocks", "blocks", "segments", "turns", "entries", "items"):
            if isinstance(v.get(k), list):
                return _transcript(v[k])
        if isinstance(v.get("text"), str):
            return _transcript(v["text"])
        return []
    if isinstance(v, str):
        out = []
        for line in v.splitlines():
            line = line.strip()
            if not line:
                continue
            m = re.match(r"^(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*)?([^:]{1,60}):\s+(.*)$", line)
            if m and not m.group(2).strip().isdigit():
                ts = m.group(1)
                start = None
                if ts:
                    parts = [int(x) for x in ts.split(":")]
                    start = sum(p * 60 ** i for i, p in enumerate(reversed(parts))) * 1000
                out.append({"speaker": m.group(2).strip(), "start": start, "text": m.group(3).strip()})
            elif out:
                out[-1]["text"] += " " + line
            else:
                out.append({"speaker": "", "start": None, "text": line})
        return out
    out = []
    for b in v if isinstance(v, list) else []:
        if isinstance(b, str):
            out.append({"speaker": "", "start": None, "text": b})
            continue
        if not isinstance(b, dict):
            continue
        sp = b.get("speaker")
        speaker = (sp.get("name") if isinstance(sp, dict) else sp) or b.get("speaker_name") or b.get("name") or ""
        words = b.get("words")
        text = b.get("text") or b.get("content") or (" ".join(w.get("text", w) if isinstance(w, dict) else str(w) for w in words) if isinstance(words, list) else words) or ""
        out.append({"speaker": str(speaker).strip(), "start": _ts(b.get("start_time") or b.get("start") or b.get("timestamp")), "text": str(text).strip()})
    return [b for b in out if b["text"]]


def parse_meeting(p, source="readai"):
    """read.ai webhook payload (or similar JSON) -> meeting record fields."""
    if not isinstance(p, dict):
        raise ValueError("Expected a JSON object")
    if isinstance(p.get("meeting"), dict):  # some wrappers nest the meeting
        p = {**p, **p["meeting"]}
    start, end = _ts(p.get("start_time") or p.get("started_at") or p.get("start")), _ts(p.get("end_time") or p.get("ended_at") or p.get("end"))
    participants = [x for x in (_person(q) for q in (p.get("participants") or p.get("attendees") or [])) if x["name"] or x["email"]]
    chapters = []
    for c in p.get("chapter_summaries") or p.get("chapters") or []:
        if isinstance(c, dict):
            chapters.append({"title": _text(c.get("title") or c.get("name")), "summary": _text(c.get("description") or c.get("summary") or c.get("text")),
                             "start": _ts(c.get("start_time"))})
        elif isinstance(c, str):
            chapters.append({"title": "", "summary": c, "start": None})
    transcript = _transcript(p.get("transcript"))
    sid = str(p.get("session_id") or p.get("id") or p.get("meeting_id") or "").strip()
    owner = _person(p["owner"]) if p.get("owner") else None
    title = _text(p.get("title") or p.get("name") or p.get("subject")) or "Meeting"
    return {
        "title": title[:300],
        "start": start, "end": end,
        "durationMin": round((end - start) / 60000) if start and end and end > start else None,
        "platform": str(p.get("platform") or "").strip(),
        "platformMeetingId": str(p.get("platform_meeting_id") or "").strip(),
        "participants": participants,
        "owner": owner,
        "summary": _text(p.get("summary")),
        "actionItems": [{"text": t, "taskId": None} for t in _list_of_text(p.get("action_items") or p.get("actionItems"))],
        "keyQuestions": _list_of_text(p.get("key_questions") or p.get("questions")),
        "topics": _list_of_text(p.get("topics")),
        "chapters": [c for c in chapters if c["title"] or c["summary"]],
        "transcript": transcript,
        "reportUrl": str(p.get("report_url") or p.get("url") or "").strip(),
        "source": source,
        "sourceId": sid,
        "trigger": p.get("trigger") or "",
    }


def apply_rules(meeting, cfg):
    """Choose space, tags and folder from the user's rules (first matching rule wins; tags add up)."""
    space, tags, folder = cfg.get("defaultSpace") or "business", [], None
    hay = " ".join([meeting["title"], meeting.get("platform", "")] + [f"{x['name']} {x['email']}" for x in meeting["participants"]]).lower()
    first = True
    for r in cfg.get("rules") or []:
        words = [w.strip().lower() for w in str(r.get("match", "")).split(",") if w.strip()]
        if words and any(w in hay for w in words):
            if first:
                space = r.get("space") or space
                folder = r.get("folderId") or folder
                first = False
            tags += [t.strip().lstrip("#").lower() for t in str(r.get("tags", "")).split(",") if t.strip()]
    return space, sorted(set(tags)), folder


def store_meeting(fields, cfg, raw=None):
    """Create or update (same read.ai session id) a meeting record. Returns the record."""
    now = int(time.time() * 1000)
    rid = ("readai-" + re.sub(r"[^\w-]", "", fields["sourceId"])) if fields.get("sourceId") else "mtg-" + secrets.token_hex(8)
    existing = storage.get_record("meetings", rid)
    space, tags, folder = apply_rules(fields, cfg)
    doc = {**(existing or {}), **fields, "id": rid, "updatedAt": now}
    if existing:  # keep what the user organized / ticked
        for k in ("spaceId", "tags", "folderId", "pinned", "favorite", "archived", "color", "projectId", "notes"):
            if k in existing:
                doc[k] = existing[k]
        done = {a.get("text"): a.get("taskId") for a in existing.get("actionItems") or []}
        for a in doc["actionItems"]:
            a["taskId"] = done.get(a["text"])
    else:
        doc.update({"spaceId": space, "tags": tags, "folderId": folder, "createdAt": now})
    if raw is not None:
        doc["raw"] = raw if len(json.dumps(raw)) < 2_000_000 else None
    storage.put_record("meetings", rid, doc)
    if cfg.get("autoTasks") and not existing:
        for a in doc["actionItems"]:
            tid = "task-" + secrets.token_hex(8)
            storage.put_record("tasks", tid, {"id": tid, "title": a["text"][:200], "done": False, "due": "", "priority": "none", "notes": f"From meeting: {doc['title']}",
                                              "tags": doc["tags"], "spaceId": doc["spaceId"], "folderId": doc.get("folderId"), "source": {"type": "meeting", "id": rid},
                                              "createdAt": now, "updatedAt": now})
            a["taskId"] = tid
        storage.put_record("meetings", rid, doc)
    return doc


def verify_signature(secret, body, header):
    """X-Read-Signature: HMAC-SHA256 of the raw body with your signing secret (hex or base64, optional 'sha256=' prefix)."""
    if not secret:
        return True
    if not header:
        return False
    sig = header.split("=", 1)[1] if header.lower().startswith("sha256=") else header
    mac = hmac.new(secret.encode(), body, hashlib.sha256).digest()
    return any(hmac.compare_digest(sig.strip(), cand) for cand in (mac.hex(), base64.b64encode(mac).decode()))


# ---------------------------------------------------------------- HTTP
def handle_public(h):
    """Webhook endpoint: called before the login gate. Returns True if handled."""
    path = h.path.split("?", 1)[0]
    if not path.startswith("/hooks/readai"):
        return False
    token = path[len("/hooks/readai"):].strip("/") or dict(x.split("=", 1) for x in h.path.partition("?")[2].split("&") if "=" in x).get("t", "")
    with _lock:
        cfg = load_cfg()
    if not token or not hmac.compare_digest(token, cfg["token"]):
        h.send_json({"error": "unknown webhook"}, 404)
        return True
    if h.command == "GET":  # handy for checking the URL from a browser
        h.send_json({"ok": True, "app": config.APP_NAME, "connector": "read.ai", "received": cfg.get("received", 0)})
        return True
    if h.command != "POST":
        h.send_json({"error": "method not allowed"}, 405)
        return True
    body = h.read_body()
    if not verify_signature(cfg.get("secret"), body, h.headers.get("X-Read-Signature")):
        h.send_json({"error": "bad signature"}, 401)
        return True
    try:
        payload = json.loads(body or b"{}")
    except ValueError:
        h.send_json({"error": "invalid JSON"}, 400)
        return True
    if payload.get("trigger") == "meeting_start":  # nothing useful yet; the full report comes at meeting_end
        h.send_json({"ok": True, "ignored": "meeting_start"})
        return True
    try:
        with _lock:
            doc = store_meeting(parse_meeting(payload), cfg, raw=payload)
            cfg = load_cfg()
            cfg["received"] = cfg.get("received", 0) + 1
            cfg["lastAt"] = int(time.time() * 1000)
            cfg["lastTitle"] = doc["title"]
            save_cfg(cfg)
        h.send_json({"ok": True, "id": doc["id"]})
    except Exception as e:
        h.send_json({"error": f"could not import: {e}"}, 400)
    return True


def handle(h):
    """Signed-in endpoints for the settings dialog and manual import."""
    path = h.path.split("?", 1)[0]
    if not path.startswith("/integrations/readai/"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    sub = path[len("/integrations/readai/"):]
    with _lock:
        cfg = load_cfg()
        if sub == "config" and h.command == "GET":
            h.send_json({k: cfg[k] for k in ("token", "defaultSpace", "rules", "autoTasks", "received") if k in cfg} | {"hasSecret": bool(cfg.get("secret")), "lastAt": cfg.get("lastAt"), "lastTitle": cfg.get("lastTitle")})
            return True
        if sub == "config" and h.command == "POST":
            b = h.json_body()
            for k in ("defaultSpace", "rules", "autoTasks"):
                if k in b:
                    cfg[k] = b[k]
            if b.get("secret") is not None:
                cfg["secret"] = b["secret"].strip()
            save_cfg(cfg)
            h.send_json({"ok": True})
            return True
        if sub == "rotate" and h.command == "POST":
            cfg["token"] = secrets.token_urlsafe(24)
            save_cfg(cfg)
            h.send_json({"token": cfg["token"]})
            return True
        if sub == "import" and h.command == "POST":
            b = h.json_body()
            try:
                data = b.get("payload")
                if isinstance(data, str):
                    try:
                        data = json.loads(data)
                    except ValueError:
                        data = {"title": b.get("title") or "Imported meeting", "transcript": data, "start_time": b.get("date")}
                if b.get("title") and isinstance(data, dict) and not data.get("title"):
                    data["title"] = b["title"]
                fields = parse_meeting(data, source=b.get("source") or "import")
                if b.get("spaceId"):
                    cfg = {**cfg, "rules": [], "defaultSpace": b["spaceId"]}
                doc = store_meeting(fields, cfg, raw=data if isinstance(data, dict) and data.get("session_id") else None)
                h.send_json({"ok": True, "id": doc["id"]})
            except Exception as e:
                h.send_json({"error": f"Could not read that meeting: {e}"}, 400)
            return True
    h.send_json({"error": "not found"}, 404)
    return True
