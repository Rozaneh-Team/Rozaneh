#!/usr/bin/env python3
"""Build a source ZIP from an explicit allowlist, never runtime or Git data."""
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parent.parent
DIRECTORIES = ('app', 'static', 'docs', 'scripts', 'live')
FILES = ('README.md', 'LICENSE', 'requirements.txt', 'main.py', 'Dockerfile',
         'compose.yaml', '.env.example', '.dockerignore', 'start.sh',
         'railway.toml', 'railpack.json')
EXCLUDE = {'__pycache__', '.git', '.env', 'data', 'node_modules', '.venv'}
ALLOWED_SUFFIXES = {'.py', '.md', '.html', '.css', '.js', '.cjs', '.json', '.svg', '.png', '.gif', '.jpg', '.jpeg', '.webp', '.woff', '.woff2', '.ttf'}


def entries():
    for name in FILES:
        path = ROOT / name
        if path.is_file() and not path.is_symlink():
            yield path
    for name in DIRECTORIES:
        for path in sorted((ROOT / name).rglob('*')):
            relative = path.relative_to(ROOT)
            if any(part in EXCLUDE for part in relative.parts) or any(p.is_symlink() for p in [path, *path.parents] if p != ROOT and ROOT in p.parents):
                continue
            name = path.name.lower()
            forbidden = ('.db', '.db-wal', '.db-shm', '.sqlite', '.sqlite-wal',
                         '.sqlite-shm', '.sqlite3', '.sqlite3-wal', '.sqlite3-shm', '.log', '.pyc')
            if path.is_file() and path.suffix.lower() in ALLOWED_SUFFIXES and not name.endswith(forbidden) and not name.startswith('.env'):
                yield path


def main():
    if len(sys.argv) != 2:
        raise SystemExit('Usage: python scripts/create-release-zip.py OUTPUT.zip')
    output = Path(sys.argv[1]).resolve()
    if output.suffix.lower() != '.zip':
        raise SystemExit('Output must end in .zip')
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in entries():
            if path.resolve() != output:
                archive.write(path, Path('rozaneh') / path.relative_to(ROOT))
    print('Created', output)


if __name__ == '__main__':
    main()
