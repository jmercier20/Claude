#!/usr/bin/env python3
"""
Run the browser tests against a throw-away copy of Ollama Studio.

    python tests/run_e2e.py tests/e2e_phase1.cjs [output-folder]

* starts the mock Ollama (port 11999) and Ollama Studio (port 9199) with a NEW temporary data folder
* sets the test password "testpass123"
* runs the Playwright script with node, then stops only the two processes it started
Your real data/ folder is never touched.
"""
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)


def wait(url, secs=10):
    end = time.time() + secs
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=1)
            return True
        except urllib.error.HTTPError:
            return True
        except Exception:
            time.sleep(0.2)
    return False


def main():
    script = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix="os-shots-")
    data = tempfile.mkdtemp(prefix="os-test-data-")
    env = dict(os.environ, OS_DATA_DIR=data, PORT="9199", OLLAMA_HOST="http://127.0.0.1:11999", QUIET="1", TELEGRAM_API="http://127.0.0.1:11998")
    subprocess.run([sys.executable, "-c", "import auth; auth.set_password('testpass123')"], cwd=APP, env=env, check=True)
    no_mock = os.environ.get("NO_MOCK") == "1"  # simulate "Ollama is not running"
    mock = None if no_mock else subprocess.Popen([sys.executable, os.path.join(HERE, "mock_ollama.py"), "11999"], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    tg = subprocess.Popen([sys.executable, os.path.join(HERE, "mock_telegram.py"), "11998"], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    srv = subprocess.Popen([sys.executable, "server.py"], cwd=APP, env=env, stdout=open(os.path.join(out, "server.log"), "w"), stderr=subprocess.STDOUT)
    try:
        if not ((no_mock or wait("http://127.0.0.1:11999/api/version")) and wait("http://127.0.0.1:9199/login")):
            sys.exit("servers did not start")
        r = subprocess.run(["node", script, out, data], cwd=APP)
        sys.exit(r.returncode)
    finally:
        for p in (srv, mock, tg):
            if p is None:
                continue
            p.terminate()
            try:
                p.wait(5)
            except Exception:
                p.kill()
        print("screenshots + server log in:", out)
        print("test data folder:", data)


if __name__ == "__main__":
    main()
