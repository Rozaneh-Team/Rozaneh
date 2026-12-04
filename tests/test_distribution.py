"""Release ZIP must not package local data, credentials or symlinks."""
import importlib.util
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts/create-release-zip.py'
spec = importlib.util.spec_from_file_location('release_zip', SCRIPT)
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class DistributionTests(unittest.TestCase):
    def test_allowlist_excludes_runtime_secrets_and_symlinks(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for folder in ('app', 'static', 'docs', 'scripts', 'data', 'local-data'):
                (root / folder).mkdir()
            (root / 'README.md').write_text('safe')
            (root / 'app' / 'module.py').write_text('safe')
            (root / 'app' / '.env').write_text('secret')
            (root / 'docs' / 'accidental-secret.zip').write_text('secret')
            (root / 'app' / 'settings.db').write_text('secret')
            (root / 'app' / 'settings.db-wal').write_text('secret')
            (root / 'app' / 'settings.sqlite3-shm').write_text('secret')
            (root / 'data' / 'rozaneh.db').write_text('secret')
            (root / 'local-data' / 'rozaneh.db').write_text('secret')
            try:
                (root / 'docs' / 'external').symlink_to(root / 'data', target_is_directory=True)
            except OSError:
                pass
            with patch.object(release, 'ROOT', root):
                paths = {p.relative_to(root).as_posix() for p in release.entries()}
            self.assertEqual(paths, {'README.md', 'app/module.py'})

    def test_real_zip_has_startup_files_but_no_runtime_data(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / 'release.zip'
            subprocess.run([sys.executable, str(SCRIPT), str(output)], check=True, capture_output=True)
            with zipfile.ZipFile(output) as z:
                names = set(z.namelist())
                self.assertIn('rozaneh/app/main.py', names)
                self.assertIn('rozaneh/.env.example', names)
                self.assertIn('rozaneh/compose.yaml', names)
                self.assertIn('rozaneh/live/relay.cjs', names)
                self.assertIn('rozaneh/live/package-lock.json', names)
                self.assertFalse(any('/node_modules/' in n for n in names))
                self.assertIn('rozaneh/scripts/create-release-zip.py', names)
                self.assertFalse(any('/data/' in n or '/local-data/' in n or n.endswith('.db') for n in names))
                self.assertNotIn('rozaneh/.env', names)

if __name__ == '__main__':
    unittest.main()
