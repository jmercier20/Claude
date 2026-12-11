"""
Ollama Studio - shared configuration.

Everything Ollama Studio stores lives in ./data next to this file (or OS_DATA_DIR).
It never reads or writes the data of any other app (for example Ollama Studio).
"""
import os
import sys

APP_NAME = "Ollama Studio"
APP_ID = "ollama-studio"
VERSION = "2.4.0"  # keep in sync with APP_VERSION in public/js/app.js

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
DATA_DIR = os.path.realpath(os.environ.get("OS_DATA_DIR") or os.path.join(BASE_DIR, "data"))

PORT = int(os.environ.get("PORT", "9000"))
HOST = os.environ.get("BIND", "127.0.0.1")
OLLAMA_HOST = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "base")
WHISPER_DEVICE = os.environ.get("WHISPER_DEVICE", "auto").lower()  # auto = graphics card if it works, else processor
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")


def _guard_data_dir():
    """Refuse to run against another app's data folder (e.g. ../ollama-studio-fee/data)."""
    parts = DATA_DIR.replace("\\", "/").lower().split("/")
    if "ollama-studio-fee" in parts:
        sys.exit(f"Refusing to start: OS_DATA_DIR points inside the Ollama Studio folder ({DATA_DIR}). "
                 "Ollama Studio must use its own data folder.")


_guard_data_dir()


def data_path(*names):
    if not os.path.isdir(DATA_DIR):
        os.makedirs(DATA_DIR, exist_ok=True)
        try:
            os.chmod(DATA_DIR, 0o700)  # only you can open it (Linux/macOS; on Windows see install.bat)
        except Exception:
            pass
    return os.path.join(DATA_DIR, *names)


def write_private(path, text):
    """Write a file readable only by the current user (best effort on Windows)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, path)
