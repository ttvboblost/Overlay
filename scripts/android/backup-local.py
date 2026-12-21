"""Downloads exactly one file on the same Android. No external network."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from secrets import token_urlsafe
from hmac import compare_digest
from time import monotonic
import sys

if sys.argv[1:] == ["teste"]:
    data, name = b"Teste local do Bob Lost Studio. Este arquivo nao tem segredos.\n", "teste-bob-studio.txt"
elif not sys.argv[1:]:
    path = Path.home() / ".bob-lost-studio-signing" / "release.p12"
    if not path.is_file() or not 512 <= path.stat().st_size <= 65536:
        sys.exit("Chave local ausente ou inesperada. Nada foi compartilhado.")
    data, name = path.read_bytes(), "bob-lost-studio-release.p12"
else:
    sys.exit("Uso: python backup-local.py [teste]")

route = "/" + token_urlsafe(32)
finished = False

class Download(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        global finished
        if (self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}"
                or not self.path.isascii() or not compare_digest(self.path, route)
                or self.headers.get("Sec-Fetch-Site") == "cross-site"):
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Disposition", f'attachment; filename="{name}"')
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)
        self.wfile.flush()
        finished = True

    def setup(self):
        super().setup()
        self.connection.settimeout(3)

with HTTPServer(("127.0.0.1", 0), Download) as server:
    server.timeout = 0.5
    print(f"Abra este endereço no Chrome deste mesmo celular:\nhttp://127.0.0.1:{server.server_port}{route}", flush=True)
    print("O endereço fecha após um download ou quatro minutos. Não mande o endereço por chat.", flush=True)
    deadline = monotonic() + 240
    while not finished and monotonic() < deadline:
        server.handle_request()
    print("Download local concluído." if finished else "Tempo esgotado. Nada foi compartilhado externamente.")
