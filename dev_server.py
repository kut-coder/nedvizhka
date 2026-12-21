"""Локальная проверка приложения без Cloudflare и GitHub."""

from __future__ import annotations

import hashlib
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "data.json"
PASSWORD_FILE = ROOT / ".local-password"
HOST = "127.0.0.1"
PORT = 8765


def current_password() -> str:
    if not PASSWORD_FILE.exists():
        PASSWORD_FILE.write_text("1234", encoding="utf-8")
    return PASSWORD_FILE.read_text(encoding="utf-8").strip()


def read_data() -> tuple[dict, str]:
    raw = DATA_FILE.read_bytes()
    return json.loads(raw.decode("utf-8")), hashlib.sha1(raw).hexdigest()


def write_data(data: dict) -> str:
    raw = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    DATA_FILE.write_bytes(raw)
    return hashlib.sha1(raw).hexdigest()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-App-Password")
        self.send_header("Access-Control-Allow-Methods", "GET,PUT,OPTIONS")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/data":
            data, sha = read_data()
            self._json(200, {"data": data, "sha": sha})
            return
        super().do_GET()

    def do_PUT(self):
        if self.path.split("?", 1)[0] != "/api/data":
            self._json(404, {"error": "Not found"})
            return
        if self.headers.get("X-App-Password") != current_password():
            self._json(401, {"error": "Неверный пароль"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        data = payload.get("data")
        if not isinstance(data, dict) or "expenses" not in data or "objects" not in data:
            self._json(400, {"error": "Некорректные данные"})
            return
        if "incomes" in data and not isinstance(data.get("incomes"), list):
            self._json(400, {"error": "Некорректные данные"})
            return
        current, sha = read_data()
        incoming_sha = payload.get("sha") or ""
        if incoming_sha and incoming_sha != sha:
            self._json(409, {"error": "conflict", "data": current, "sha": sha})
            return
        new_sha = write_data(data)
        self._json(200, {"data": data, "sha": new_sha})

    def _json(self, status: int, body: dict):
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, format, *args):
        print("[%s] %s" % (self.log_date_time_string(), format % args))


if __name__ == "__main__":
    current_password()
    print(f"Откройте http://{HOST}:{PORT}")
    print("Локальный пароль для записи: 1234")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
