#!/usr/bin/env python3
"""Turnier: Display (nur lesen) und Admin (nur lokal) in einem Prozess.

Start:  python server.py
Display: http://127.0.0.1:8001/      Admin: http://127.0.0.1:8002/
"""
import json, os, socket, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from mimetypes import guess_type
from pathlib import Path

DISPLAY_HOST = "0.0.0.0"     # Display im lokalen Netz erreichbar ("127.0.0.1" = nur dieser Rechner)
BASE = Path(__file__).resolve().parent
DATA = BASE / "tournament.json"
LOCK = threading.Lock()


def lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


def make_handler(root, writable, index):
    class Handler(BaseHTTPRequestHandler):
        def reply(self, code, body, ctype="text/plain; charset=utf-8"):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/api/state":
                with LOCK:
                    try:
                        return self.reply(200, DATA.read_bytes(), "application/json; charset=utf-8")
                    except OSError:
                        return self.reply(500, b'{"error":"no data"}', "application/json")
            if path == "/display" or path.startswith("/display/"):
                path = path[8:] or "/"
            rel = index if path in ("", "/") else path.lstrip("/")
            f = (root / rel).resolve()
            if root not in f.parents or not f.is_file():
                return self.reply(404, b"Not found")
            self.reply(200, f.read_bytes(), (guess_type(f.name)[0] or "text/plain") + "; charset=utf-8")

        def do_POST(self):
            if not writable or self.path.split("?")[0] != "/api/state":
                return self.reply(403, b"Forbidden")
            try:
                data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                if not isinstance(data, dict):
                    raise ValueError("Ungültiger Zustand")
                with LOCK:
                    tmp = DATA.with_suffix(".tmp")
                    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
                    os.replace(tmp, DATA)
                self.reply(200, b'{"success":true}', "application/json")
            except (ValueError, OSError) as e:
                self.reply(400, json.dumps({"success": False, "error": str(e)}).encode(), "application/json")

        def log_message(self, *args):
            pass

    return Handler


def serve(host, port, folder, writable, name):
    srv = ThreadingHTTPServer((host, port), make_handler((BASE / folder).resolve(), writable, folder + ".html"))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print(f"{name}: http://127.0.0.1:{port}/")


if __name__ == "__main__":
    if not DATA.exists():
        DATA.write_text("{}", encoding="utf-8")
    serve(DISPLAY_HOST, 8001, "display", False, "Display")
    if DISPLAY_HOST == "0.0.0.0":
        print(f"Display im Netzwerk: http://{lan_ip()}:8001/")
    serve("127.0.0.1", 8002, "admin", True, "Admin  ")
    print("Strg+C zum Beenden")
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        print("\nBeendet.")
