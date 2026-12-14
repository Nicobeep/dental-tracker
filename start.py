"""Run Midnight on a stable, loopback-only browser origin."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

HOST = "127.0.0.1:8473"
FILES = {"index.html": "text/html", "app.js": "text/javascript",
         "model.js": "text/javascript", "styles.css": "text/css",
         "tooth.svg": "image/svg+xml"}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        name = self.path[1:] or "index.html"
        if self.headers.get("Host") != HOST or name not in FILES:
            return self.send_error(404)
        body = Path(__file__).with_name(name).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", FILES[name] + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8473), Handler) as server:
        print("Open http://" + HOST + "/ in your usual profile. Ctrl+C stops the server.")
        webbrowser.open("http://" + HOST + "/")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
