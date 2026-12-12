#!/usr/bin/env python3
"""
A tiny fake Ollama server for automated tests (no real models needed).

    python tests/mock_ollama.py 11999

* /api/version, /api/tags, /api/show, /api/ps
* /api/chat (streaming or not). Behaviours triggered by the last user message:
    "add a task ..."      -> calls the create_task tool, then confirms
    "json tasks"/format   -> returns {"tasks":[...]} (used by "find tasks in this chat")
    anything else         -> echoes a short Markdown answer
* /api/embed              -> deterministic fake embeddings (bag of words hashed to 64 dims)
"""
import hashlib
import json
import math
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = [
    {"name": "mock-llama:latest", "model": "mock-llama:latest", "size": 2_000_000_000, "modified_at": "2026-11-01T10:00:00Z",
     "details": {"family": "llama", "parameter_size": "3B", "quantization_level": "Q4_K_M"}, "caps": ["completion", "tools"]},
    {"name": "mock-vision:latest", "model": "mock-vision:latest", "size": 4_000_000_000, "modified_at": "2026-11-01T10:00:00Z",
     "details": {"family": "gemma3", "parameter_size": "4B", "quantization_level": "Q4_K_M"}, "caps": ["completion", "vision"]},
    {"name": "nomic-embed-text:latest", "model": "nomic-embed-text:latest", "size": 270_000_000, "modified_at": "2026-11-01T10:00:00Z",
     "details": {"family": "nomic-bert", "parameter_size": "137M", "quantization_level": "F16"}, "caps": ["embedding"]},
]


LAST = {}


def embed(text, dims=64):
    v = [0.0] * dims
    for w in re.findall(r"\w+", text.lower()):
        h = int(hashlib.md5(w.encode()).hexdigest(), 16)
        v[h % dims] += 1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}") if n else {}

    def send(self, obj, status=200):
        data = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/last":
            return self.send(LAST)
        if self.path == "/api/version":
            return self.send({"version": "0.0.0-mock"})
        if self.path == "/api/tags":
            return self.send({"models": [{k: v for k, v in m.items() if k != "caps"} for m in MODELS]})
        if self.path == "/api/ps":
            return self.send({"models": []})
        self.send({"error": "not found"}, 404)

    def do_DELETE(self):
        self.send({})

    def do_POST(self):
        b = self.body()
        if self.path == "/api/show":
            m = next((m for m in MODELS if m["name"] == b.get("model") or m["name"].split(":")[0] == b.get("model")), None)
            if not m:
                return self.send({"error": f"model '{b.get('model')}' not found"}, 404)
            return self.send({"capabilities": m["caps"], "model_info": {"llama.context_length": 8192}, "template": "{{ .Prompt }}", "details": m["details"]})
        if self.path == "/api/embed":
            inp = b.get("input")
            inp = inp if isinstance(inp, list) else [inp]
            return self.send({"model": b.get("model"), "embeddings": [embed(t) for t in inp]})
        if self.path == "/api/generate":
            return self.send({"done": True, "response": ""})
        if self.path == "/api/chat":
            return self.chat(b)
        self.send({"error": "not found"}, 404)

    def chat(self, b):
        model = b.get("model", "")
        if not any(m["name"] == model or m["name"].split(":")[0] == model for m in MODELS):
            return self.send({"error": f"model \"{model}\" not found, try pulling it first"}, 404)
        msgs = b.get("messages", [])
        LAST.clear(); LAST.update(b)
        system = " ".join(m.get("content", "") for m in msgs if m.get("role") == "system")
        last = next((m for m in reversed(msgs) if m.get("role") == "user"), {}).get("content", "")
        after_tool = msgs and msgs[-1].get("role") == "tool"
        tools = [t["function"]["name"] for t in b.get("tools", [])]
        if b.get("format") == "json" and "summarize meeting transcripts" in system:
            return self.send({"message": {"role": "assistant", "content": json.dumps({"summary": "- Agreed on the launch date\n- Budget approved", "action_items": ["Mock: prepare the launch checklist"], "key_questions": ["Who owns QA?"], "topics": ["Launch"]})}, "done": True})
        if b.get("format") == "json" and "design clear diagrams" in system:
            return self.send({"message": {"role": "assistant", "content": json.dumps({"title": "Onboarding", "direction": "TB", "nodes": [
                {"id": "a", "label": "Sign up", "shape": "ellipse", "color": "green"}, {"id": "b", "label": "Welcome email", "shape": "rectangle", "color": "blue"},
                {"id": "c", "label": "Needs help?", "shape": "diamond", "color": "yellow"}, {"id": "d", "label": "Support call", "shape": "rectangle", "color": "red"}],
                "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}, {"from": "c", "to": "d", "label": "yes"}]})}, "done": True})
        if b.get("format") == "json" or "json tasks" in last.lower():
            reply = {"message": {"role": "assistant", "content": json.dumps({"tasks": [
                {"title": "Send the proposal to Acme", "due": "2026-12-05", "priority": "high", "notes": "They asked on the call"},
                {"title": "Book the follow-up meeting", "due": "", "priority": "medium", "notes": ""}]})}, "done": True}
            return self.send(reply)
        if b.get("stream") is False:
            title = "Mock chat title" if "title" in last.lower() else "Mock answer"
            return self.send({"message": {"role": "assistant", "content": title}, "done": True})
        parts = []
        sheet_call = None
        low = last.lower()
        if not after_tool and "budget spreadsheet" in low and "create_spreadsheet" in tools:
            sheet_call = ("create_spreadsheet", {"name": "Budget 2027", "sheets": [{"name": "Budget", "columns": [{"header": "Month"}, {"header": "Income", "format": "currency"}, {"header": "Expenses", "format": "currency"}, {"header": "Net", "format": "currency"}],
                          "rows": [["Jan", 5000, 3200, "=B2-C2"], ["Feb", 5200, 3100, "=B3-C3"], ["Mar", 4800, 3900, "=B4-C4"]], "totals": {"columns": ["Income", "Expenses", "Net"]}, "filter": True}]})
        elif not after_tool and "add vat" in low and "edit_spreadsheet" in tools:
            sheet_call = ("edit_spreadsheet", {"file": "Budget 2027", "operations": [{"op": "add_column", "sheet": "Budget", "header": "VAT", "formula": "B{r}*0.15", "format": "currency", "last_row": 4}]})
        elif not after_tool and "read my budget" in low and "read_spreadsheet" in tools:
            sheet_call = ("read_spreadsheet", {"file": "Budget 2027"})
        elif not after_tool and "onedrive sheet" in low and "onedrive_excel_write" in tools:
            sheet_call = ("onedrive_excel_write", {"id": "ITEM1", "sheet": "Sales", "range": "C2:C3", "values": [["=A2*B2"], ["=A3*B3"]]})
        elif not after_tool and "list onedrive" in low and "onedrive_excel_read" in tools:
            sheet_call = ("onedrive_excel_read", {"id": "ITEM1", "sheet": "Sales"})
        if sheet_call:
            parts.append({"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": sheet_call[0], "arguments": sheet_call[1]}}]}, "done": False})
            parts.append({"message": {"role": "assistant", "content": ""}, "done": True, "eval_count": 5, "eval_duration": 100000000})
        elif not after_tool and "remember that" in last.lower() and "remember" in tools:
            parts.append({"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "remember", "arguments": {"fact": last.lower().split("remember that", 1)[1].strip()}}}]}, "done": False})
            parts.append({"message": {"role": "assistant", "content": ""}, "done": True, "eval_count": 5, "eval_duration": 100000000})
        elif not after_tool and "add a task" in last.lower() and "create_task" in tools:
            parts.append({"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "create_task", "arguments": {"title": "Call the accountant", "due": "2026-12-04", "priority": "high"}}}]}, "done": False})
            parts.append({"message": {"role": "assistant", "content": ""}, "done": True, "eval_count": 5, "eval_duration": 100000000})
        else:
            text = "Done — the task result came back: " + msgs[-1]["content"] if after_tool else f"## Mock answer\n\nYou said: **{last[:200]}**\n\n- point one\n- point two\n"
            for w in re.findall(r"\S+\s*", text):
                parts.append({"message": {"role": "assistant", "content": w}, "done": False})
            parts.append({"message": {"role": "assistant", "content": ""}, "done": True, "eval_count": 42, "eval_duration": 500000000, "prompt_eval_count": 10})
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        for p in parts:
            line = (json.dumps(p) + "\n").encode()
            self.wfile.write(b"%x\r\n%s\r\n" % (len(line), line))
            self.wfile.flush()
            time.sleep(0.01)
        self.wfile.write(b"0\r\n\r\n")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 11999
    print(f"mock ollama on {port}")
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
