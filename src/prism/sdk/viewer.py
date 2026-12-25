"""Serve a built Prism UI and one set of run files on loopback."""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlencode, urlsplit


REPORT_FILES = {"runs.json", "report.json", "advice.json"}
HOST = "127.0.0.1"


def serve(dist, output, port):
    dist = dist.resolve()
    output = output.resolve()
    if not (dist / "index.html").is_file():
        raise ValueError(f"No built Prism UI in {dist}. Run npm ci and npm run build in web/ first.")
    for name in sorted(REPORT_FILES):
        if not (output / name).is_file():
            raise ValueError(f"Missing {output / name}. Run the experiment first.")

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(dist), **kwargs)

        def parse_request(self):
            if not super().parse_request():
                return False
            host = self.headers.get("Host", "")
            if host not in (HOST, "localhost", f"{HOST}:{self.server.server_port}",
                            f"localhost:{self.server.server_port}"):
                self.send_error(403)
                return False
            return True

        def translate_path(self, path):
            route = unquote(urlsplit(path).path)
            relative = route.lstrip("/")
            if relative in REPORT_FILES:
                report = (output / relative).resolve()
                return str(report) if report.is_relative_to(output) else str(dist)
            if not relative:
                return str(dist / "index.html")
            candidate = (dist / relative).resolve()
            return str(candidate) if candidate.is_relative_to(dist) and candidate.is_file() else str(dist)

        def list_directory(self, path):
            self.send_error(404)
            return None

    with ThreadingHTTPServer((HOST, port), Handler) as server:
        query = urlencode({"report": "/report.json", "runs": "/runs.json", "advice": "/advice.json"})
        print(f"Open http://{HOST}:{server.server_port}/?{query} (Ctrl+C to stop).", flush=True)
        server.serve_forever()
