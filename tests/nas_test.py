"""Synthetic HTTP and login checks. Never reads the user's operational database."""
import contextlib
from http.client import HTTPConnection
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server
from nas_auth import Access

DATA = {'format': 'homestay-settlement', 'version': 5, 'units': ['Synthetic unit'], 'inactiveUnits': [], 'incomeBasis': 'checkin', 'bookings': [], 'expenses': [], 'settlementPayments': []}
PASSWORD = 'Synthetic test password only'


class NasTest(unittest.TestCase):
    def test_auth_setup_restart_expiry_throttle_and_no_reset(self):
        with tempfile.TemporaryDirectory() as directory:
            access = Access(directory)
            key = access.key_path.read_text().strip()
            with self.assertRaises(ValueError): access.login({'password': PASSWORD, 'key': 'wrong'}, 'test', True)
            token = access.login({'password': PASSWORD, 'key': key}, 'test', True)
            self.assertTrue(access.authenticated('homestay_session=' + token))
            self.assertFalse(access.key_path.exists())
            self.assertNotIn(PASSWORD, access.path.read_text())
            self.assertEqual(access.path.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(ValueError): access.login({'password': PASSWORD, 'key': key}, 'test', True)
            restarted = Access(directory)
            self.assertFalse(restarted.authenticated('homestay_session=' + token))
            token = restarted.login({'password': PASSWORD}, 'test')
            restarted.logout('homestay_session=' + token)
            self.assertFalse(restarted.authenticated('homestay_session=' + token))
            token = restarted.login({'password': PASSWORD}, 'test')
            with patch('nas_auth.time.monotonic', return_value=10**20):
                self.assertFalse(restarted.authenticated('homestay_session=' + token))
            pending = Path(directory) / 'pending'; pending.mkdir()
            locked = Access(pending)
            for _ in range(10):
                with self.assertRaises(ValueError): locked.login({'password': PASSWORD, 'key': 'wrong'}, 'bad', True)
            with self.assertRaises(PermissionError): locked.login({'password': PASSWORD, 'key': locked.setup_key}, 'bad', True)
            access.path.write_text('{}')
            with self.assertRaises(ValueError): Access(directory)

    def test_http_guards_shared_save_conflict_and_disk_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            books = server.Books(directory); access = Access(directory)
            origin = 'http://homestay.test:9842'
            http = server.ThreadingHTTPServer(('127.0.0.1', 0), server.handler(books, 9842, origin, access))
            thread = threading.Thread(target=http.serve_forever, daemon=True); thread.start()
            cookie = ''
            def request(method, path, value=None, extra=None, raw=None):
                connection = HTTPConnection('127.0.0.1', http.server_address[1], timeout=5)
                headers = {'Host': 'homestay.test:9842', 'Cookie': cookie}
                if value is not None: headers.update({'Content-Type': 'application/json', 'X-HomeStay-Request': '1', 'Origin': origin})
                if raw is not None: headers.update({'Content-Type': 'application/octet-stream', 'X-HomeStay-Request': '1', 'Origin': origin})
                headers.update(extra or {})
                connection.request(method, path, raw if raw is not None else json.dumps(value) if value is not None else None, headers)
                result = connection.getresponse(); body = result.read(); output = (result.status, dict(result.getheaders()), body); connection.close(); return output
            try:
                self.assertEqual(request('GET', '/')[0:1], (303,))
                self.assertEqual(request('GET', '/api/state')[0], 401)
                self.assertEqual(request('GET', '/api/info')[0], 401)
                self.assertEqual(request('POST', '/api/inventory-invoice', raw=b'not pdf', extra={'Content-Type': 'application/pdf'})[0], 401)
                self.assertEqual(request('POST', '/api/booking-reservations', extra={'Content-Type': 'application/octet-stream', 'X-HomeStay-Request': '1', 'Content-Length': '0'})[0], 401)
                self.assertEqual(request('GET', '/core.js')[0], 401)
                self.assertEqual(request('GET', '/health')[0], 200)
                self.assertEqual(request('GET', '/login')[0], 200)
                self.assertEqual(request('GET', '/login.js')[0], 200)
                self.assertEqual(request('GET', '/i18n.js')[0], 200)
                self.assertEqual(request('GET', '/api/session', extra={'Host': 'attacker.test'})[0], 403)
                self.assertEqual(request('POST', '/api/setup', {'key': access.setup_key, 'password': PASSWORD}, {'Origin': 'http://attacker.test'})[0], 403)
                status, headers, _ = request('POST', '/api/setup', {'key': access.setup_key, 'password': PASSWORD})
                self.assertEqual(status, 200)
                self.assertIn('HttpOnly; SameSite=Strict', headers['Set-Cookie'])
                cookie = headers['Set-Cookie'].split(';')[0]
                self.assertEqual(request('GET', '/')[0], 200)
                self.assertEqual(request('GET', '/data/access.json')[0], 404)
                self.assertEqual(request('GET', '/nas_auth.py')[0], 404)
                self.assertEqual(request('GET', '/booking_report.py')[0], 404)
                self.assertEqual(request('GET', '/invoice_report.py')[0], 404)
                self.assertEqual(request('POST', '/api/inventory-invoice', raw=b'not pdf', extra={'Content-Type': 'application/pdf'})[0], 400)
                self.assertEqual(request('POST', '/api/inventory-invoice', raw=b'not pdf', extra={'Content-Type': 'application/pdf', 'Origin': 'http://attacker.test'})[0], 403)
                self.assertEqual(request('GET', '/vendor/xlrd/__init__.py')[0], 404)
                fixture = (ROOT / 'tests/fixtures/booking-reservations.xls').read_bytes()
                status, _, payload = request('POST', '/api/booking-reservations', raw=fixture)
                self.assertEqual(status, 200)
                extracted = json.loads(payload)['rows']
                self.assertEqual(extracted[1][2], '2026-10-01')
                self.assertEqual(extracted[1][6], '1 A-101')
                self.assertNotIn('Price', extracted[0]); self.assertNotIn('Phone number', extracted[0])
                self.assertEqual(books.read()['revision'], 0)
                self.assertEqual(request('POST', '/api/booking-reservations', raw=b'not excel')[0], 400)
                self.assertEqual(request('POST', '/api/booking-reservations', raw=fixture, extra={'Origin': 'http://attacker.test'})[0], 403)
                self.assertEqual(request('POST', '/api/booking-reservations', raw=fixture, extra={'X-HomeStay-Request': ''})[0], 403)
                self.assertEqual(request('POST', '/api/booking-reservations', raw=fixture, extra={'Content-Length': '10000001'})[0], 400)
                self.assertEqual(request('GET', '/api/state', extra={'Sec-Fetch-Site': 'cross-site'})[0], 403)
                self.assertEqual(request('PUT', '/api/state', {'data': DATA, 'revision': 0}, {'X-HomeStay-Request': ''})[0], 403)
                status, _, body = request('PUT', '/api/state', {'data': DATA, 'revision': 0})
                self.assertEqual(status, 200); self.assertTrue(json.loads(body)['shared'])
                self.assertEqual(request('PUT', '/api/state', {'data': DATA, 'revision': 0})[0], 409)
                self.assertEqual(server.Books(directory).read()['data'], DATA)
                self.assertEqual(request('POST', '/api/logout', {})[0], 200)
                self.assertEqual(request('PUT', '/api/state', {'data': DATA, 'revision': 1})[0], 401)
                cookie = ''
                self.assertEqual(request('POST', '/api/login', {'password': PASSWORD})[0], 200)
                self.assertEqual(books.read()['revision'], 1)
            finally:
                http.shutdown(); http.server_close(); thread.join()

    def test_lan_requires_explicit_valid_origin_before_creating_data(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'untouched'
            for origin in ['', 'http://bad.test/', 'http://user:pass@bad.test', 'http://bad.test:99999', 'http://bad.test:0', 'http://bad.test\n:9842']:
                with self.subTest(origin=origin), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    server.main(['--listen', '0.0.0.0', '--origin', origin, '--data-dir', str(target)])
            self.assertFalse(target.exists())


if __name__ == '__main__': unittest.main()
