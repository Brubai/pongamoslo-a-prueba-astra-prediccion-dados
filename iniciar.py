from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from pathlib import Path
import webbrowser
import argparse
import socket
import json
from tempfile import TemporaryDirectory


class Handler(SimpleHTTPRequestHandler):
    def reply(self, status, data):
        payload = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.path not in ("/analyze", "/waveform"):
            return self.reply(404, {"error": "Ruta desconocida."})
        if (self.client_address[0] != "127.0.0.1" or self.headers.get("Host") != host
                or self.headers.get("Origin", f"http://{host}") != f"http://{host}"):
            return self.reply(403, {"error": "El análisis requiere abrir la app en la PC desde 127.0.0.1."})
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 100 * 1024**2:
                return self.reply(413, {"error": "Enviá un video de hasta 100 MB."})
            from analisis import analyze, waveform
            with TemporaryDirectory() as folder:
                path = Path(folder) / "clip.bin"
                path.write_bytes(self.rfile.read(size))
                data = waveform(path) if self.path == "/waveform" else analyze(path)
            self.reply(200, data)
        except ImportError:
            self.reply(503, {"error": "Instalá las dependencias con py -m pip install -r requirements.txt"})
        except ValueError as exc:
            self.reply(422, {"error": str(exc)})
        except Exception as exc:
            self.log_error("Error de análisis: %s", exc)
            self.reply(500, {"error": "No se pudo analizar el video. Volvé a intentarlo."})


def ip_local():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.connect(("192.0.2.1", 80))
        return sock.getsockname()[0]

if __name__ == "__main__":
    handler = partial(Handler, directory=str(Path(__file__).parent / "web"))
    parser = argparse.ArgumentParser()
    parser.add_argument("--celular", action="store_true", help="Compartir la app en la red local")
    parser.add_argument("--ip", help="Dirección LAN de esta PC")
    parser.add_argument("--puerto", type=int, default=8765)
    parser.add_argument("--sin-navegador", action="store_true")
    args = parser.parse_args()
    host = (args.ip or ip_local()) if args.celular else "127.0.0.1"
    with ThreadingHTTPServer((host, args.puerto), handler) as server:
        url = f"http://{host}:{server.server_port}/"
        print(url, flush=True)
        if not args.celular and not args.sin_navegador:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
