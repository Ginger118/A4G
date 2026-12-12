"""Read-only local gallery serving an explicit set of A4G preview files."""
import argparse
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
WORKSPACE = REPO.parents[1]
HISTORY = REPO / '建模规划' / '历史版本'
RUNTIME = REPO / 'a4g_unified' / '.runtime' / 'asset-gallery'
PROTOTYPES = {
    'layer': WORKSPACE / 'a4g_layers',
    'domain': WORKSPACE / 'bos_domain_dictionary',
    'actions': WORKSPACE / 'bos_action_dictionary',
    'dual': WORKSPACE / 'bos_dual_lens',
    'radar': WORKSPACE / 'bos_radar',
    'radar-wave': WORKSPACE / 'bos_wave' / 'bos_radar',
    'wave': WORKSPACE / 'bos_wave' / 'wave',
}
PUBLIC_SUFFIXES = {'.html', '.json', '.js', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif'}

class Gallery(SimpleHTTPRequestHandler):
    def translate_path(self, url):
        parts = unquote(urlsplit(url).path).strip('/').split('/')
        if any(part.startswith('.') for part in parts):
            return str(HERE / '.missing')
        match parts:
            case ['']:
                return str(HERE / 'index.html')
            case [name] if name in {'index.html', 'gallery.js', 'assets.json'}:
                return str(HERE / name)
            case ['previews', name] if Path(name).suffix == '.jpg':
                base, path = RUNTIME, RUNTIME / name
            case ['history', name] if Path(name).suffix == '.html':
                base, path = HISTORY, HISTORY / name
            case ['prototype', key, *rest] if key in PROTOTYPES and rest:
                base = PROTOTYPES[key]
                path = base.joinpath(*rest)
                if path.suffix not in PUBLIC_SUFFIXES:
                    return str(HERE / '.missing')
            case _:
                return str(HERE / '.missing')
        if path.resolve().is_relative_to(base.resolve()) and path.is_file():
            return str(path)
        return str(HERE / '.missing')

    def list_directory(self, path):
        self.send_error(HTTPStatus.NOT_FOUND)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "connect-src 'self' http://127.0.0.1:53513; form-action 'self'; object-src 'none'")
        super().end_headers()

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=53514)
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.port), Gallery) as server:
        print(f'http://127.0.0.1:{args.port}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
