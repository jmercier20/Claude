#!/usr/bin/env python3
"""Check that data saved by the previous Ollama Studio (no spaces, no search index) opens in this version.

    python tests/migrate_check.py      (uses a temporary copy, never your real data)
"""
import json, os, sqlite3, subprocess, sys, tempfile, time, urllib.request, http.cookiejar

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
data = tempfile.mkdtemp(prefix="os-migrate-")
# 1. a database exactly like the old version wrote it
c = sqlite3.connect(os.path.join(data, "studio.db"))
c.execute("CREATE TABLE records (store TEXT NOT NULL, id TEXT NOT NULL, doc TEXT, seq INTEGER NOT NULL, deleted INTEGER DEFAULT 0, blob_id TEXT, PRIMARY KEY (store, id))")
c.execute("CREATE TABLE blobs (id TEXT PRIMARY KEY, mime TEXT, data BLOB)")
rows = [("projects", {"id": "p1", "name": "Old project", "description": "from before", "instructions": "", "createdAt": 1, "updatedAt": 1}),
        ("chats", {"id": "c1", "title": "Old chat about invoices", "projectId": "p1", "model": "mock-llama:latest", "messages": [{"id": "m1", "role": "user", "content": "hello invoices", "fileIds": []}], "createdAt": 1, "updatedAt": 2}),
        ("files", {"id": "f1", "name": "old.txt", "kind": "text", "text": "quarterly numbers", "size": 17, "blobId": "f1", "projectId": "p1", "chatId": None, "createdAt": 1}),
        ("meta", {"id": "settings", "values": {"theme": "hal", "userName": "J", "model": "mock-llama:latest"}}),
        ("meta", {"id": "plugins", "state": {"web": {"enabled": True, "config": {}}}})]
for i, (store, doc) in enumerate(rows, 1):
    c.execute("INSERT INTO records VALUES (?,?,?,?,0,?)", (store, doc["id"], json.dumps(doc), i, doc.get("blobId")))
c.execute("INSERT INTO blobs VALUES ('f1','text/plain',?)", (b"quarterly numbers",))
c.commit(); c.close()

env = dict(os.environ, OS_DATA_DIR=data, PORT="9198", OLLAMA_HOST="http://127.0.0.1:1", QUIET="1")
subprocess.run([sys.executable, "-c", "import auth; auth.set_password('testpass123')"], cwd=APP, env=env, check=True)
srv = subprocess.Popen([sys.executable, "server.py"], cwd=APP, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
ok = True
try:
    time.sleep(1.5)
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    op.open(urllib.request.Request("http://127.0.0.1:9198/auth/login", data=json.dumps({"password": "testpass123"}).encode(),
                                   headers={"Content-Type": "application/json", "X-OS-Client": "1"}))
    snap = json.loads(op.open("http://127.0.0.1:9198/data/changes?since=0").read())
    stores = {}
    for ch in snap["changes"]:
        stores.setdefault(ch["store"], []).append(ch["doc"])
    checks = {
        "old chat still there": any(x["title"] == "Old chat about invoices" for x in stores.get("chats", [])),
        "old project still there": any(x["name"] == "Old project" for x in stores.get("projects", [])),
        "old file + original blob": op.open("http://127.0.0.1:9198/data/blob/f1").read() == b"quarterly numbers",
        "old settings (theme) kept": any(x["id"] == "settings" and x["values"]["theme"] == "hal" for x in stores.get("meta", [])),
        "full-text search indexes old data": any(r["id"] == "c1" for r in json.loads(op.open("http://127.0.0.1:9198/api/search?q=invoices&space=personal").read())["results"]),
    }
    for k, v in checks.items():
        print(("ok   " if v else "FAIL ") + k)
        ok &= v
finally:
    srv.terminate(); srv.wait(5)
sys.exit(0 if ok else 1)
