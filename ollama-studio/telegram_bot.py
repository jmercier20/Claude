"""
Telegram connector: chat with your Ollama Studio assistant from the Telegram app (text and voice notes).

* Uses the official Telegram Bot API with long polling, so it needs NO public address / port forwarding.
* Only paired Telegram accounts may use the bot: send "/start <pairing code>" to the bot once.
* Each Telegram conversation is saved as a normal chat (tagged #telegram) in the chosen space, so you can
  continue it in the app on any device. "/new" starts a fresh conversation.
* Voice notes are transcribed with the offline Whisper model when faster-whisper is installed.

Settings live in data/telegram.json (bot token, paired accounts, model, space).
"""
import json
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import os

import config
import storage

CFG_PATH = config.data_path("telegram.json")
API = os.environ.get("TELEGRAM_API", "https://api.telegram.org").rstrip("/")
_lock = threading.Lock()
_status = {"running": False, "error": "", "bot": ""}
transcribe = None  # set by server.py: callable(path) -> text, when Whisper is installed
OLLAMA = config.OLLAMA_HOST if "://" in config.OLLAMA_HOST else "http://" + config.OLLAMA_HOST


def load_cfg():
    try:
        with open(CFG_PATH, encoding="utf-8") as f:
            cfg = json.load(f)
    except Exception:
        cfg = {}
    cfg.setdefault("enabled", False)
    cfg.setdefault("token", "")
    cfg.setdefault("allowed", [])
    cfg.setdefault("chatMap", {})
    cfg.setdefault("offset", 0)
    cfg.setdefault("model", "")
    cfg.setdefault("spaceId", "personal")
    if not cfg.get("pairCode"):
        cfg["pairCode"] = f"{secrets.randbelow(900000) + 100000}"
    return cfg


def save_cfg(cfg):
    config.write_private(CFG_PATH, json.dumps(cfg, indent=2))


# ---------------------------------------------------------------- Telegram API
def tg(token, method, params=None, timeout=35):
    data = json.dumps(params or {}).encode()
    req = urllib.request.Request(f"{API}/bot{token}/{method}", data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            j = json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            j = json.loads(e.read())
        except Exception:
            raise RuntimeError(f"Telegram HTTP {e.code}")
    if not j.get("ok"):
        raise RuntimeError(j.get("description") or "Telegram error")
    return j["result"]


def send(token, chat_id, text):
    text = text.strip() or "(empty reply)"
    for i in range(0, len(text), 4000):  # Telegram's limit is 4096 characters per message
        tg(token, "sendMessage", {"chat_id": chat_id, "text": text[i:i + 4000], "disable_web_page_preview": True})


# ---------------------------------------------------------------- assistant
def _meta_settings():
    rec = storage.get_record("meta", "settings") or {}
    return rec.get("values") or {}


def system_prompt(space_id):
    s = _meta_settings()
    parts = []
    if s.get("systemPrompt"):
        parts.append(s["systemPrompt"])
    parts.append(f"Current date and time: {time.strftime('%A %Y-%m-%d %H:%M')}.")
    sp = storage.get_record("spaces", space_id) or {}
    parts.append(f"You are the user's assistant in their \"{sp.get('name', space_id)}\" space, replying in the Telegram app. Keep answers short and use plain text (no Markdown tables).")
    if s.get("userName"):
        parts.append(f"The user's name is {s['userName']}.")
    if sp.get("instructions"):
        parts.append(sp["instructions"])
    if not s.get("memoryOff"):
        mem = [m["text"] for m in storage.all_records("memories") if (m.get("spaceId") or "personal") == space_id and m.get("enabled") is not False and not m.get("archived")]
        if mem:
            parts.append("Things the user asked you to remember:\n" + "\n".join("- " + t for t in mem))
    return "\n\n".join(parts)


def ollama_chat(model, messages):
    body = json.dumps({"model": model, "messages": messages, "stream": False, "options": {"num_ctx": 8192}}).encode()
    req = urllib.request.Request(OLLAMA.rstrip("/") + "/api/chat", data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        j = json.loads(r.read())
    if j.get("error"):
        raise RuntimeError(j["error"])
    return re.sub(r"<think>[\s\S]*?</think>", "", j.get("message", {}).get("content", "")).strip()


def pick_model(cfg):
    if cfg.get("model"):
        return cfg["model"]
    sp = storage.get_record("spaces", cfg.get("spaceId") or "personal") or {}
    return sp.get("model") or _meta_settings().get("model") or ""


def handle_message(cfg, token, msg):
    chat_id = msg["chat"]["id"]
    user = msg.get("from") or {}
    uid = user.get("id")
    text = (msg.get("text") or msg.get("caption") or "").strip()

    if text.startswith("/start"):
        code = text[6:].strip()
        if uid in cfg["allowed"]:
            return send(token, chat_id, "You're already connected. Just send a message. /new starts a new conversation.")
        if code and code == cfg["pairCode"]:
            cfg["allowed"].append(uid)
            cfg["pairCode"] = f"{secrets.randbelow(900000) + 100000}"  # one-time code
            save_cfg(cfg)
            return send(token, chat_id, "Connected to Ollama Studio. Send me a message or a voice note. /new starts a new conversation.")
        return send(token, chat_id, "To connect, send /start followed by the pairing code shown in Ollama Studio → Connectors → Telegram.")
    if uid not in cfg["allowed"]:
        return send(token, chat_id, "This bot is private. Pair it first: /start <pairing code> (see Ollama Studio → Connectors → Telegram).")
    if text == "/new":
        cfg["chatMap"].pop(str(chat_id), None)
        save_cfg(cfg)
        return send(token, chat_id, "Started a new conversation.")

    voice = msg.get("voice") or msg.get("audio")
    if voice and not text:
        if not transcribe:
            return send(token, chat_id, "Voice notes need offline speech recognition: install faster-whisper (install.bat) and restart Ollama Studio.")
        f = tg(token, "getFile", {"file_id": voice["file_id"]})
        url = f"{API}/file/bot{token}/{f['file_path']}"
        path = config.data_path("tg-voice-" + secrets.token_hex(4) + os.path.splitext(f["file_path"])[1])
        urllib.request.urlretrieve(url, path)
        try:
            text = transcribe(path)
        finally:
            try:
                os.remove(path)
            except OSError:
                pass
        if not text:
            return send(token, chat_id, "I couldn't hear anything in that voice note.")
        send(token, chat_id, f"🎤 {text}")
    if not text:
        return send(token, chat_id, "I can read text and voice notes.")

    model = pick_model(cfg)
    if not model:
        return send(token, chat_id, "No model is selected. Open Ollama Studio and pick a model (or set one in Connectors → Telegram).")
    try:
        tg(token, "sendChatAction", {"chat_id": chat_id, "action": "typing"}, timeout=10)
    except Exception:
        pass
    now = int(time.time() * 1000)
    space = cfg.get("spaceId") or "personal"
    rid = cfg["chatMap"].get(str(chat_id))
    rec = storage.get_record("chats", rid) if rid else None
    if not rec:
        rid = "tg-" + secrets.token_hex(8)
        rec = {"id": rid, "title": "Telegram: " + text[:50], "model": model, "messages": [], "spaceId": space, "tags": ["telegram"],
               "projectId": None, "folderId": None, "source": "telegram", "autoTitled": True, "createdAt": now, "updatedAt": now}
        cfg["chatMap"][str(chat_id)] = rid
        save_cfg(cfg)
    rec["messages"].append({"id": secrets.token_hex(8), "role": "user", "content": text, "fileIds": [], "createdAt": now, "via": "telegram"})
    history = [{"role": "system", "content": system_prompt(rec.get("spaceId") or space)}]
    for m in rec["messages"][-30:]:
        if m.get("role") in ("user", "assistant") and m.get("content"):
            history.append({"role": m["role"], "content": re.sub(r"<think>[\s\S]*?</think>", "", m["content"])})
    try:
        answer = ollama_chat(model, history)
    except Exception as e:
        answer = ""
        send(token, chat_id, f"Sorry, the model failed: {e}")
    if answer:
        rec["messages"].append({"id": secrets.token_hex(8), "role": "assistant", "content": answer, "model": model, "createdAt": int(time.time() * 1000), "via": "telegram"})
        send(token, chat_id, answer)
    rec["updatedAt"] = int(time.time() * 1000)
    storage.put_record("chats", rid, rec)


def loop():
    _status["running"] = True
    while True:
        cfg = load_cfg()
        token = cfg.get("token")
        if not (cfg.get("enabled") and token):
            _status["error"] = ""
            time.sleep(3)
            continue
        try:
            updates = tg(token, "getUpdates", {"offset": cfg.get("offset", 0), "timeout": 25, "allowed_updates": ["message"]}, timeout=40)
            _status["error"] = ""
            for u in updates:
                with _lock:
                    cfg = load_cfg()
                    cfg["offset"] = u["update_id"] + 1
                    save_cfg(cfg)
                if u.get("message"):
                    try:
                        handle_message(cfg, token, u["message"])
                    except Exception as e:
                        _status["error"] = f"message failed: {e}"
        except Exception as e:
            _status["error"] = str(e)
            time.sleep(10)


def start():
    threading.Thread(target=loop, name="telegram", daemon=True).start()


# ---------------------------------------------------------------- HTTP (signed in)
def handle(h):
    path = h.path.split("?", 1)[0]
    if not path.startswith("/integrations/telegram/"):
        return False
    if h.command == "POST" and h.headers.get("X-OS-Client") != "1":
        h.send_json({"error": "forbidden"}, 403)
        return True
    sub = path[len("/integrations/telegram/"):]
    with _lock:
        cfg = load_cfg()
        if sub == "config" and h.command == "GET":
            save_cfg(cfg)
            h.send_json({"enabled": cfg["enabled"], "hasToken": bool(cfg["token"]), "bot": cfg.get("bot", ""), "paired": len(cfg["allowed"]),
                         "pairCode": cfg["pairCode"], "model": cfg["model"], "spaceId": cfg["spaceId"], "error": _status["error"],
                         "voice": transcribe is not None})
            return True
        if sub == "config" and h.command == "POST":
            b = h.json_body()
            if b.get("token"):
                try:
                    me = tg(b["token"].strip(), "getMe", timeout=15)
                except Exception as e:
                    h.send_json({"error": f"Telegram didn't accept that token: {e}"}, 400)
                    return True
                if b["token"].strip() != cfg["token"]:
                    cfg.update({"token": b["token"].strip(), "allowed": [], "chatMap": {}, "offset": 0})
                cfg["bot"] = me.get("username", "")
            for k in ("enabled", "model", "spaceId"):
                if k in b:
                    cfg[k] = b[k]
            save_cfg(cfg)
            h.send_json({"ok": True, "bot": cfg.get("bot", "")})
            return True
        if sub == "unpair" and h.command == "POST":
            cfg.update({"allowed": [], "chatMap": {}})
            save_cfg(cfg)
            h.send_json({"ok": True})
            return True
    h.send_json({"error": "not found"}, 404)
    return True
