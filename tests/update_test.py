"""Exercise managed upgrades against disposable, loopback-only books."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server
from nas_auth import Access


def release(directory, name):
    target = directory / name
    target.mkdir()
    for folder in ('vendor', 'app'):
        shutil.copytree(ROOT / folder, target / folder, ignore=shutil.ignore_patterns('__pycache__'))
    for source in ('invoice_report.py', 'booking_report.py', 'nas_auth.py'):
        shutil.copyfile(ROOT / source, target / source)
    code = (ROOT / 'server.py').read_text()
    binding = 'ThreadingHTTPServer((args.listen, args.port)'
    assert binding in code
    (target / 'server.py').write_text(code.replace(binding, 'ThreadingHTTPServer(("127.0.0.1", args.port)'))
    return target


class ManagedUpdateTest(unittest.TestCase):
    def test_reject_incomplete_data_and_malformed_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(ValueError):
                server.check_books(directory)
            self.assertEqual(list(Path(directory).iterdir()), [])
        for profile in [None, {}, {'parties': ['A', 'a']}, {'parties': ['<A>', 'B']},
                        {'parties': ['A', 'B'], 'stock': [[0, -1, 2]] * 7}]:
            with self.assertRaises(ValueError):
                server.household_settings(json.dumps(profile))

    def test_switch_and_recover_without_writing_books(self):
        spec = importlib.util.spec_from_file_location('launcher', ROOT / 'docker/update/launcher.py')
        launcher = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(launcher)
        with tempfile.TemporaryDirectory() as directory, socket.socket() as sock:
            base = Path(directory)
            launcher.RELEASES = base / 'releases'
            launcher.STATE = base / 'state'
            launcher.DATA = base / 'data'
            launcher.RELEASES.mkdir()
            launcher.STATE.mkdir()
            sock.bind(('127.0.0.1', 0))
            launcher.PORT = sock.getsockname()[1]
            sock.close()
            books = server.Books(launcher.DATA)
            login = Access(launcher.DATA)
            login.login({'password': 'Synthetic test only', 'key': login.key_path.read_text().strip()}, 'test', True)
            data = {'format': 'homestay-settlement', 'version': 5, 'units': ['U-1'], 'inactiveUnits': [],
                    'incomeBasis': 'checkin', 'bookings': [], 'expenses': [], 'settlementPayments': []}
            books.save(data, 0)
            before = {p: p.read_bytes() for p in launcher.DATA.rglob('*') if p.is_file()}
            a, b, broken, missing = [c * 40 for c in 'abcd']
            release(launcher.RELEASES, a)
            release(launcher.RELEASES, b)
            bad = release(launcher.RELEASES, broken) / 'server.py'
            bad.write_text('if __name__ == "__main__": raise SystemExit(8)\n' + bad.read_text())
            request = launcher.RELEASES / 'requested'
            def select(name):
                tmp = request.with_suffix('.new')
                tmp.write_text(name + '\n')
                tmp.replace(request)
            def wait(marker, value):
                deadline = time.monotonic() + 12
                while time.monotonic() < deadline and thread.is_alive():
                    if launcher.revision(launcher.STATE / marker) == value:
                        return
                    time.sleep(.05)
                self.fail('Unconfirmed ' + marker)
            select(a)
            thread = threading.Thread(target=launcher.run)
            with patch.dict(os.environ, {'HOMESTAY_ORIGIN': f'http://127.0.0.1:{launcher.PORT}',
                                         'HOMESTAY_PROFILE': '{"parties":["Oak","Elm"]}'}):
                thread.start()
                try:
                    wait('active', a)
                    self.assertTrue(launcher.ready(a))
                    select(b)
                    wait('active', b)
                    self.assertEqual(launcher.revision(launcher.STATE / 'previous'), a)
                    select(missing)
                    wait('failed', missing)
                    self.assertTrue(launcher.ready(b))
                    select(broken)
                    wait('failed', broken)
                    self.assertTrue(launcher.ready(b))
                    self.assertEqual(launcher.revision(launcher.STATE / 'active'), b)
                    request.unlink()
                    time.sleep(2.2)
                    self.assertTrue(launcher.ready(b))
                finally:
                    launcher.STOP.set()
                    thread.join(8)
            self.assertFalse(thread.is_alive())
            self.assertEqual(books.read()['revision'], 1)
            self.assertEqual(before, {p: p.read_bytes() for p in launcher.DATA.rglob('*') if p.is_file()})


if __name__ == '__main__':
    unittest.main()
