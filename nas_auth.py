"""Optional household login for the LAN edition; no third-party packages."""
import hashlib
import hmac
from http.cookies import SimpleCookie, CookieError
import json
import os
from pathlib import Path
import secrets
import threading
import time

COOKIE = 'homestay_session'
LIFETIME = 12 * 60 * 60
ITERATIONS = 600000


class Access:
    def __init__(self, directory):
        self.path = Path(directory) / 'access.json'
        self.key_path = Path(directory) / 'setup-key.txt'
        self.lock = threading.Lock()
        self.sessions = {}
        self.failures = {}
        self.credentials = None
        self.setup_key = None
        if self.path.exists():
            record = json.loads(self.path.read_text())
            if set(record) != {'salt', 'hash', 'iterations'} or record['iterations'] != ITERATIONS or len(bytes.fromhex(record['salt'])) != 32 or len(bytes.fromhex(record['hash'])) != 32:
                raise ValueError('Invalid access.json. Restore its backup; login was not reset.')
            self.credentials = record
            self.key_path.unlink(missing_ok=True)
        else:
            self.setup_key = secrets.token_urlsafe(32)
            with os.fdopen(os.open(self.key_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w') as key:
                key.write(self.setup_key + '\n')

    def authenticated(self, header):
        try:
            cookie = SimpleCookie(); cookie.load(header or '')
            token = cookie[COOKIE].value if COOKIE in cookie else ''
        except CookieError:
            return False
        with self.lock:
            now = time.monotonic()
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            return token in self.sessions

    def logout(self, header):
        try:
            cookie = SimpleCookie(); cookie.load(header or '')
            with self.lock:
                self.sessions.pop(cookie[COOKIE].value if COOKIE in cookie else '', None)
        except CookieError:
            pass

    def login(self, values, address, setup=False):
        with self.lock:
            now = time.monotonic()
            self.failures = {ip: item for ip, item in self.failures.items() if item[1] > now}
            attempts, until = self.failures.get(address, (0, now + 300))
            if attempts >= 10 or (address not in self.failures and len(self.failures) >= 256):
                raise PermissionError('Too many attempts. Wait five minutes, then try again.')
            password = values.get('password')
            if not isinstance(password, str) or not 12 <= len(password) <= 128:
                raise ValueError('Use a password with 12 to 128 characters.')
            if setup:
                if self.credentials:
                    raise ValueError('A password is already set. Sign in instead.')
                key = values.get('key', '')
                valid = isinstance(key, str) and hmac.compare_digest(key.encode(), self.setup_key.encode())
            else:
                valid = self.credentials and hmac.compare_digest(
                    hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(self.credentials['salt']), ITERATIONS).hex(), self.credentials['hash'])
            if not valid:
                self.failures[address] = (attempts + 1, until)
                raise ValueError('Incorrect setup key.' if setup else 'Incorrect password.')
            if setup:
                salt = secrets.token_bytes(32)
                record = {'salt': salt.hex(), 'iterations': ITERATIONS, 'hash': hashlib.pbkdf2_hmac('sha256', password.encode(), salt, ITERATIONS).hex()}
                # Exclusive creation prevents setup ever replacing an existing password file.
                with os.fdopen(os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as target:
                    json.dump(record, target); target.flush(); os.fsync(target.fileno())
                self.credentials = record
                self.setup_key = None
                self.key_path.unlink(missing_ok=True)
            self.failures.pop(address, None)
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            if len(self.sessions) >= 100:
                self.sessions.pop(next(iter(self.sessions)))
            token = secrets.token_urlsafe(32)
            self.sessions[token] = now + LIFETIME
            return token
