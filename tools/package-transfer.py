"""Create a portable EvacSense archive without caches or external DB credentials."""
from pathlib import Path
from contextlib import closing
import argparse
import hashlib
import json
import os
import re
import sqlite3
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {'.review', '.git', '.gradle', 'node_modules', '.npm-cache', 'target', 'campus-data', '.idea', '.vscode', '__pycache__', 'mobile-logs', 'captures', '.cxx', '.externalNativeBuild', '.navigation'}
SKIP_EXTENSIONS = {'.log', '.lck', '.tmp', '.pyc', '.jks', '.keystore', '.sqlite', '.sqlite-wal', '.sqlite-shm'}

def clean_properties(text):
    return re.sub(r'(?m)^\s*supabase\.db\.url\s*=.*$', 'supabase.db.url=${SUPABASE_DB_URL:}', text)

def build_archive(output):
    source_jar = ROOT / 'backend/target/evacsense-backend-1.0.0.jar'
    for required in [source_jar, ROOT/'frontend/build/index.html', ROOT/'EvacSense-Mobile.apk', ROOT/'backend/evacsense.sqlite']:
        if not required.is_file():
            raise SystemExit(f'Missing prerequisite: {required.relative_to(ROOT)}. Build the app first.')
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    original_properties = (ROOT/'backend/src/main/resources/application.properties').read_text(encoding='utf-8')
    # Exact credential-bearing URLs are retained in memory only for archive verification.
    secret_urls = re.findall(r'postgres(?:ql)?://[^\s]+:[^\s]+@[^\s]+', original_properties)
    manifest = []
    with tempfile.TemporaryDirectory(prefix='evacsense-transfer-') as temp_dir:
        temp = Path(temp_dir)
        database = temp/'evacsense.sqlite'
        with closing(sqlite3.connect((ROOT/'backend/evacsense.sqlite').as_uri()+'?mode=ro', uri=True)) as source_db:
            with closing(sqlite3.connect(database)) as target_db:
                source_db.backup(target_db)
                if target_db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                    raise RuntimeError('The database snapshot failed its integrity check.')
        portable_jar = temp/'evacsense.jar'
        with zipfile.ZipFile(source_jar) as src, zipfile.ZipFile(portable_jar, 'w') as dst:
            for info in src.infolist():
                content = src.read(info)
                if info.filename == 'BOOT-INF/classes/application.properties':
                    content = clean_properties(content.decode('utf-8')).encode('utf-8')
                # Keep nested dependency JARs STORED, as required by Spring Boot.
                dst.writestr(info, content)
        with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            def add(relative, data):
                relative = relative.replace('\\', '/')
                archive.writestr('EvacSense/'+relative, data)
                manifest.append({'path': relative, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
            for folder, directories, files in os.walk(ROOT):
                relative_dir = Path(folder).relative_to(ROOT)
                directories[:] = sorted(d for d in directories if d not in SKIP_DIRS and not (d == 'build' and relative_dir != Path('frontend')))
                for name in sorted(files):
                    path = Path(folder)/name
                    relative = path.relative_to(ROOT)
                    if path.is_symlink() or path.resolve() == output or name.startswith('~$') or name == 'local.properties' or path.suffix.lower() in SKIP_EXTENSIONS:
                        continue
                    if name.startswith('.env') and name not in {'.env.example', '.env.production'}:
                        continue
                    if path.suffix.lower() in {'.zip', '.7z', '.rar'}:
                        continue
                    if relative.as_posix() == 'frontend/.env.production':
                        data = b'REACT_APP_API_URL=\n'
                    elif relative.as_posix() == 'backend/src/main/resources/application.properties':
                        data = clean_properties(original_properties).encode('utf-8')
                    elif relative.as_posix() in {'backend/evacsense.jar', 'TRANSFER-MANIFEST.json'}:
                        continue
                    elif relative.as_posix() == 'test_mxface.py':
                        text = path.read_text(encoding='utf-8')
                        text = re.sub(r'''(?i)(["']Subscriptionkey["']\s*:\s*)["'][^"']*["']''', r'\1os.environ.get("MXFACE_API_KEY", "")', text)
                        data = ('import os\n'+text).encode('utf-8')
                    else:
                        data = path.read_bytes()
                    if any(value.encode() in data for value in secret_urls):
                        raise RuntimeError(f'External database credentials found in {relative}; refusing to package them.')
                    add(relative.as_posix(), data)
            add('backend/evacsense.sqlite', database.read_bytes())
            add('backend/evacsense.jar', portable_jar.read_bytes())
            add('backend/.env.example', b'SUPABASE_DB_URL=\nJWT_SECRET=\nMXFACE_API_KEY=\n')
            archive.writestr('EvacSense/TRANSFER-MANIFEST.json', json.dumps({'files': manifest, 'excluded': ['dependency caches', 'Android SDK and emulator disks', 'active environment secrets', 'temporary and IDE files'], 'database': 'Consistent SQLite backup; existing application data preserved.'}, indent=2))
        with zipfile.ZipFile(output) as archive:
            bad_file = archive.testzip()
            if bad_file:
                raise RuntimeError(f'Archive integrity failure: {bad_file}')
            recorded = json.loads(archive.read('EvacSense/TRANSFER-MANIFEST.json'))['files']
            for item in recorded:
                data = archive.read('EvacSense/'+item['path'])
                if hashlib.sha256(data).hexdigest() != item['sha256']:
                    raise RuntimeError(f'Checksum mismatch: {item["path"]}')
        print(json.dumps({'archive': str(output), 'files': len(manifest)+1, 'bytes': output.stat().st_size, 'sha256': hashlib.sha256(output.read_bytes()).hexdigest(), 'verified': True}))

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT.parent/'EvacSense-Transfer.zip')
    build_archive(parser.parse_args().output)
