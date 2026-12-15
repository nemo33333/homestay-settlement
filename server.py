"""HomeStay SQLite server: loopback by default, optional authenticated LAN mode."""
import argparse
import errno
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import uuid
import urllib.error
import urllib.request
from urllib.parse import urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
LOCK = threading.Lock()


def household_settings(raw):
    """Optional NAS defaults, delivered to the authenticated app only."""
    profile = json.loads(raw)
    if not isinstance(profile, dict) or set(profile) - {'parties', 'units', 'listings', 'aliases', 'stock'}:
        raise ValueError('Invalid settings.')
    for key, length, size in [('parties', 2, 40), ('units', 4, 40), ('aliases', 4, 40), ('listings', 6, 160)]:
        if key != 'parties' and key not in profile:
            continue
        rows = profile.get(key)
        if (not isinstance(rows, list) or len(rows) != length or
                any(not isinstance(v, str) or not v or v.strip() != v or len(v) > size for v in rows) or
                len({v.casefold() for v in rows}) != length):
            raise ValueError('Invalid settings.')
    if any(not re.fullmatch(r'[\w .-]+', name) or name == 'Her' for name in profile['parties']):
        raise ValueError('Invalid settings.')
    if 'stock' in profile:
        stock = profile['stock']
        if not isinstance(stock, list) or len(stock) != 7:
            raise ValueError('Invalid opening stock.')
        for row in stock:
            if (not isinstance(row, list) or len(row) not in (3, 4) or
                    any(type(v) is not int or not 0 <= v <= 100000 for v in row[:3]) or
                    len(row) == 4 and (not isinstance(row[3], str) or len(row[3]) > 200)):
                raise ValueError('Invalid opening stock.')
    return profile


HOUSEHOLD = household_settings(os.environ.get('HOMESTAY_PROFILE', '{"parties":["Partner A","Partner B"]}'))
PARTIES = HOUSEHOLD['parties']


def validate_inventory(inventory, text, day):
    def fail(message='Invalid inventory record.'):
        raise ValueError(message)

    def quantity(value, minimum=0):
        if type(value) is not int or not minimum <= value <= 100000:
            fail('Invalid inventory quantity.')
        return value

    if not isinstance(inventory, dict):
        fail()
    items, events = inventory.get('items'), inventory.get('events')
    if not isinstance(items, list) or len(items) > 500 or not isinstance(events, list) or len(events) > 20000:
        fail('Invalid inventory list.')
    levels, names, event_ids = {}, set(), set()
    for item in items:
        if not isinstance(item, dict) or any(not text(item.get(key), limit) for key, limit in (
            ('id', 80), ('name', 80), ('size', 60), ('note', 200)
        )):
            fail()
        name = (item['name'].strip().lower(), item['size'].strip().lower())
        if not item['id'].strip() or not name[0] or item['id'] in levels or name in names:
            fail('Missing or duplicate inventory item.')
        if item['minimum'] is not None:
            quantity(item['minimum'])
        quantity(item.get('otherReceived', 0))
        names.add(name)
        levels[item['id']] = (0, None)
    for row in events:
        if not isinstance(row, dict) or not text(row.get('id'), 80) or not text(row.get('item'), 80):
            fail()
        if not row['id'].strip() or row['id'] in event_ids or row['item'] not in levels:
            fail('Missing inventory item or duplicate stock record.')
        event_ids.add(row['id'])
        day(row.get('date'))
        kind = row.get('kind')
        qty = quantity(row.get('qty'), 0 if kind == 'count' else 1)
        available, in_use = levels[row['item']]
        if kind == 'count':
            available, in_use = qty, row['inUse']
            for count in (in_use, row['retired']):
                if count is not None:
                    quantity(count)
        elif kind in ('purchase', 'history'):
            amount = row.get('amount')
            if (type(amount) is not int or not 0 <= amount <= 1000000000
                    or not text(row.get('supplier'), 100) or not row['supplier'].strip()
                    or not text(row.get('reference'), 120) or not text(row.get('spec', ''), 120)):
                fail('Invalid inventory purchase.')
            if kind == 'purchase':
                available += qty
        elif kind in ('use', 'replace', 'retire'):
            if not text(row.get('unit'), 40) or not text(row.get('reason'), 200) or kind != 'use' and not row['reason'].strip():
                fail('Invalid stock activity details.')
            if kind in ('use', 'replace'):
                available -= qty
            if in_use is not None:
                if kind != 'use' and in_use < qty:
                    fail('There are fewer pieces in use than you entered.')
                in_use += qty if kind == 'use' else -qty if kind == 'retire' else 0
        else:
            fail('Invalid stock action.')
        if available < 0:
            fail('There are fewer new spares than you entered.')
        levels[row['item']] = (available, in_use)


def validate_review(review, sources, text, day, month):
    if (not isinstance(review, dict) or not isinstance(review.get('payouts'), list) or len(review['payouts']) > 20000
            or not isinstance(review.get('checks'), list) or len(review['checks']) > 101 * 12 * 3):
        raise ValueError('Invalid month-end review.')
    seen = set()
    for row in review['payouts']:
        source = row.get('sourceKey') if isinstance(row, dict) else None
        if not text(source, 120) or source in seen or not re.fullmatch(r'(Airbnb|Booking\.com):\S.*', source):
            raise ValueError('Invalid or duplicate payout reference.')
        seen.add(source)
        day(row.get('checkin'))
        day(row.get('checkout'))
        if row['checkin'] >= row['checkout']:
            raise ValueError('Invalid payout dates.')
        booking = sources.get(source)
        if 'amount' in row:
            if (not booking or booking.get('channel') != source.split(':', 1)[0]
                    or any(booking[key] != row[key] for key in ('checkin', 'checkout'))
                    or type(row['amount']) is not int or not 0 <= row['amount'] <= 1000000000
                    or row['amount'] == booking['amount']):
                raise ValueError('Invalid changed payout.')
        elif (booking or not source.startswith('Booking.com:') or not text(row.get('guest'), 1000)
              or not text(row.get('listing'), 160)):
            raise ValueError('Invalid missing payout reference.')
    checks = set()
    for row in review['checks']:
        if not isinstance(row, dict) or row.get('item') not in ('Airbnb', 'Booking.com', 'Extras'):
            raise ValueError('Invalid month-end review.')
        month(row.get('month'))
        key = (row['month'], row['item'])
        if key in checks:
            raise ValueError('Duplicate month-end review entry.')
        checks.add(key)


def validate(data):
    if not isinstance(data, dict) or data.get('format') != 'homestay-settlement' or data.get('version') not in (5, 6, 7):
        raise ValueError('Use the app to validate or upgrade this backup before saving.')
    if data.get('incomeBasis') not in ('checkin', 'checkout') or not isinstance(data.get('units'), list) or len(data['units']) > 500:
        raise ValueError('Invalid settings.')
    def text(value, maximum=200):
        return isinstance(value, str) and len(value) <= maximum
    def day(value):
        if not isinstance(value, str) or not re.fullmatch(r'(20\d\d|2100)-\d{2}-\d{2}', value):
            raise ValueError('Invalid date.')
        date.fromisoformat(value)
    def month(value):
        if not isinstance(value, str) or not re.fullmatch(r'(20\d\d|2100)-(0[1-9]|1[0-2])', value):
            raise ValueError('Invalid month.')
    ids, sources = set(), {}
    total = 0
    for key in ('bookings', 'expenses', 'settlementPayments'):
        rows = data.get(key)
        if not isinstance(rows, list) or len(rows) > 20000:
            raise ValueError('Invalid record list.')
        total += len(rows)
        for r in rows:
            if not isinstance(r, dict) or not text(r.get('id'), 80) or not r['id'] or r['id'] in ids:
                raise ValueError('Invalid or duplicate record ID.')
            ids.add(r['id'])
            for money in ('amount', 'extra') if key == 'bookings' else ('amount',):
                if type(r.get(money)) is not int or not 0 <= r[money] <= 1000000000:
                    raise ValueError('Invalid amount.')
            if key == 'bookings':
                day(r.get('checkin')); day(r.get('checkout'))
                if r['checkout'] <= r['checkin'] or r.get('receivedBy') not in PARTIES or not text(r.get('guest'), 120):
                    raise ValueError('Invalid booking.')
                if r.get('settlementMonth'):
                    month(r['settlementMonth'])
                    if not r['checkin'][:7] <= r['settlementMonth'] <= r['checkout'][:7]:
                        raise ValueError('Income month is outside the stay.')
                source = r.get('sourceKey')
                if source:
                    if not text(source, 120) or source in sources: raise ValueError('Duplicate import reference.')
                    sources[source] = r
            else:
                day(r.get('date'))
                if key == 'expenses' and r.get('paidBy') not in PARTIES: raise ValueError('Invalid expense payer.')
                if key == 'settlementPayments':
                    month(r.get('month'))
                    if r.get('from') not in PARTIES or r.get('to') not in PARTIES or r['from'] == r['to'] or not r['amount']:
                        raise ValueError('Invalid settlement payment.')
    if total > 40000 or any(not text(u, 40) or not u.strip() for u in data['units']):
        raise ValueError('Invalid units or too many records.')
    inactive = data.get('inactiveUnits')
    if not isinstance(inactive, list) or len(inactive) > 500 or any(not text(u,40) or u not in data['units'] for u in inactive):
        raise ValueError('Invalid inactive units.')
    mappings = data.get('listingMappings', [])
    if not isinstance(mappings,list) or len(mappings) > 200 or any(not isinstance(m,dict) or not text(m.get('listing'),160) or not m['listing'].strip() or m.get('unit') not in ['',*data['units']] for m in mappings):
        raise ValueError('Invalid listing mappings.')
    if data['version'] == 6 or (data['version'] == 7 and 'inventory' in data):
        validate_inventory(data.get('inventory'), text, day)
    elif 'inventory' in data:
        raise ValueError('Inventory requires the current backup format.')
    if data['version'] == 7:
        validate_review(data.get('review'), sources, text, day, month)
    elif 'review' in data:
        raise ValueError('Invalid month-end review.')


def check_books(directory):
    """Check an existing NAS installation without creating or changing the books."""
    directory = Path(directory).resolve()
    if not any((directory / f).is_file() for f in ('access.json', 'access.reset.json')):
        raise ValueError('Missing household login. Verify the NAS data mount.')
    path = directory / 'homestay.sqlite3'
    with sqlite3.connect(path.as_uri() + '?mode=ro', uri=True) as db:
        if db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise ValueError('Database check failed.')
        payload = db.execute('SELECT payload FROM books WHERE id=1').fetchone()[0]
        if payload:
            validate(json.loads(payload))


class Books:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / 'homestay.sqlite3'
        self.backups = self.directory / 'backups'
        self.backups.mkdir(exist_ok=True)
        with self.connect() as db:
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok': raise RuntimeError('Database integrity check failed. Restore a disk backup.')
            db.execute('CREATE TABLE IF NOT EXISTS books (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL, payload TEXT)')
            db.execute('INSERT OR IGNORE INTO books VALUES (1, 0, NULL)')
    def connect(self):
        return sqlite3.connect(self.path, timeout=10)
    def read(self):
        with self.connect() as db:
            revision, payload = db.execute('SELECT revision,payload FROM books WHERE id=1').fetchone()
        return {'revision': revision, 'data': json.loads(payload) if payload else None, 'database': str(self.path), 'backups': str(self.backups)}
    def save(self, data, revision):
        validate(data)
        with LOCK, self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            current = db.execute('SELECT revision FROM books WHERE id=1').fetchone()[0]
            if type(revision) is not int or current != revision: raise FileExistsError('Another window saved changes. Reload before saving.')
            stamp = datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')
            target = self.backups / f'books-{stamp}-{uuid.uuid4().hex[:8]}.sqlite3'
            with self.connect() as source, sqlite3.connect(target) as backup:
                source.backup(backup)
            db.execute('UPDATE books SET revision=?,payload=? WHERE id=1', (current + 1, json.dumps(data, ensure_ascii=False)))
            db.commit()
            for old in sorted(self.backups.glob('books-*.sqlite3'), key=lambda p: p.stat().st_mtime, reverse=True)[30:]:
                old.unlink()
        return self.read()


def handler(books, port, origin=None, access=None):
    origin = origin or f'http://127.0.0.1:{port}'
    host = urlsplit(origin).netloc
    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(15)
        def allowed(self):
            return self.headers.get('Host') == host and self.headers.get('Origin', origin) == origin and self.headers.get('Sec-Fetch-Site', 'same-origin') in ('same-origin', 'none')
        def reply(self, status, content, content_type='application/json; charset=utf-8', headers=None):
            body = json.dumps(content).encode() if content_type.startswith('application/json') else content
            self.send_response(status); self.send_header('Content-Type', content_type); self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-store'); self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('X-Frame-Options', 'DENY'); self.send_header('Referrer-Policy', 'same-origin')
            for key, value in (headers or {}).items(): self.send_header(key, value)
            self.end_headers(); self.wfile.write(body)
        def signed_in(self):
            return not access or access.authenticated(self.headers.get('Cookie'))
        def do_GET(self):
            if not self.allowed(): return self.reply(403, {'error': 'Local app access only.'})
            if self.path == '/health':
                return self.reply(200, {'status': 'ok', 'release': os.environ.get('HOMESTAY_RELEASE', 'local')})
            if access and self.path == '/api/session':
                return self.reply(200, {'authenticated': self.signed_in(), 'setup': not bool(access.credentials)})
            if access and self.path == '/login':
                return self.reply(200, (ROOT / 'app' / 'login.html').read_bytes(), 'text/html; charset=utf-8')
            if not self.signed_in() and self.path not in ('/style.css', '/login.css', '/login.js', '/i18n.js'):
                if self.path.startswith('/api/'):
                    return self.reply(401, {'error': 'Sign in again. Your unsaved form is kept in this tab.'})
                if self.path in ('/', '/index.html'):
                    return self.reply(303, b'', 'text/plain', {'Location': '/login'})
                return self.reply(401, {'error': 'Sign in to open this page.'})
            if self.path == '/api/info': return self.reply(200, {'application':'homestay-settlement','database':str(books.path),'appDirectory':str(ROOT)})
            if self.path == '/api/state': return self.reply(200, {**books.read(), 'shared': bool(access), 'household': HOUSEHOLD})
            name = 'index.html' if self.path == '/' else self.path.lstrip('/')
            allowed = {'index.html', 'style.css', 'core.js', 'csv-import.js', 'storage.js', 'app.js', 'excel.js', 'template.js', 'vendor/jszip.min.js', 'login.css', 'login.js', 'i18n.js'}
            if name not in allowed: return self.reply(404, {'error': 'Not found.'})
            path = ROOT / 'app' / name
            types = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8'}
            self.reply(200, path.read_bytes(), types[path.suffix])
        def do_PUT(self):
            if not self.allowed() or self.path != '/api/state' or self.headers.get('X-HomeStay-Request') != '1' or self.headers.get('Content-Type') != 'application/json':
                return self.reply(403, {'error': 'Use the local app to save records.'})
            if not self.signed_in(): return self.reply(401, {'error': 'Session ended. Open /login in another tab to sign in, then retry this save.'})
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 10000000: raise ValueError('Record file exceeds the 10 MB limit.')
                request = json.loads(self.rfile.read(size))
                self.reply(200, {**books.save(request['data'], request['revision']), 'shared': bool(access), 'household': HOUSEHOLD})
            except FileExistsError as e: self.reply(409, {'error': str(e)})
            except (ValueError, KeyError, TypeError) as e: self.reply(400, {'error': str(e)})
            except (OSError, sqlite3.Error): self.reply(500, {'error': 'Could not save to disk. Check free space and folder permissions. Previous records are preserved.'})
        def do_POST(self):
            if self.path == '/api/inventory-invoice':
                if not self.allowed() or self.headers.get('X-HomeStay-Request') != '1' or self.headers.get('Content-Type') != 'application/pdf':
                    return self.reply(403, {'error': 'Upload invoices through Inventory.'})
                if not self.signed_in():
                    return self.reply(401, {'error': 'Sign in again, then choose your invoice.'})
                try:
                    from invoice_report import MAX_BYTES, read
                    size = int(self.headers.get('Content-Length', 0))
                    if not 0 < size <= MAX_BYTES:
                        raise ValueError('Choose a PDF invoice under 10 MB.')
                    return self.reply(200, read(self.rfile.read(size)))
                except ValueError as error:
                    return self.reply(400, {'error': str(error)})
                except ImportError:
                    return self.reply(500, {'error': 'Install the complete invoice import update.'})
            if self.path == '/api/booking-reservations':
                if not self.allowed() or self.headers.get('X-HomeStay-Request') != '1' or self.headers.get('Content-Type') != 'application/octet-stream':
                    return self.reply(403, {'error': 'Upload the report through the Import page.'})
                if not self.signed_in(): return self.reply(401, {'error': 'Sign in again, then choose your reports once more.'})
                try:
                    size = int(self.headers.get('Content-Length', 0))
                    if not 0 < size <= 10000000: raise ValueError('Choose a Booking.com .xls report under 10 MB.')
                    from booking_report import read
                    return self.reply(200, {'rows': read(self.rfile.read(size))})
                except ValueError as error: return self.reply(400, {'error': str(error)})
                except ImportError: return self.reply(500, {'error': 'The XLS reader is missing. Install the complete app update, including vendor/xlrd.'})
            if not access or not self.allowed() or self.path not in ('/api/login', '/api/setup', '/api/logout') or self.headers.get('X-HomeStay-Request') != '1' or self.headers.get('Content-Type') != 'application/json':
                return self.reply(403, {'error': 'Use the sign-in page.'})
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 4096: raise ValueError('Invalid sign-in request.')
                values = json.loads(self.rfile.read(size))
                if not isinstance(values, dict): raise ValueError('Invalid sign-in request.')
                secure = '; Secure' if origin.startswith('https:') else ''
                if self.path == '/api/logout':
                    access.logout(self.headers.get('Cookie'))
                    return self.reply(200, {'ok': True}, headers={'Set-Cookie': f'homestay_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0{secure}'})
                token = access.login(values, self.client_address[0], self.path == '/api/setup')
                self.reply(200, {'ok': True}, headers={'Set-Cookie': f'homestay_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200{secure}'})
            except PermissionError as error: self.reply(429, {'error': str(error)}, headers={'Retry-After': '300'})
            except (ValueError, TypeError) as error: self.reply(400, {'error': str(error)})
            except OSError: self.reply(500, {'error': 'Could not save login settings. Check the data folder permissions and free space.'})
        def log_message(self, *_args): pass
    return Handler


def running_instance(port):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(f'http://127.0.0.1:{port}/api/info', timeout=2) as response:
            info = json.loads(response.read(65536))
        return info if isinstance(info,dict) and info.get('application') == 'homestay-settlement' and isinstance(info.get('database'),str) else None
    except (OSError,ValueError,urllib.error.URLError):
        return None


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--data-dir', default=str(ROOT / 'local-data'))
    parser.add_argument('--port', type=int, default=9842)
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--listen', choices=('127.0.0.1', '0.0.0.0'), default='127.0.0.1')
    parser.add_argument('--origin', default=os.environ.get('HOMESTAY_ORIGIN'))
    args = parser.parse_args(argv)
    lan = args.listen == '0.0.0.0'
    if lan:
        parsed = urlsplit(args.origin or '')
        if not re.fullmatch(r'https?://[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?', args.origin or '') or parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query or parsed.fragment:
            parser.error('LAN mode requires --origin such as http://nas.example:9842 (no trailing slash).')
        try:
            if parsed.port == 0: raise ValueError()
        except ValueError: parser.error('The origin port must be between 1 and 65535.')
    origin = args.origin if lan else f'http://127.0.0.1:{args.port}'
    url = origin + '/'
    try:
        server = ThreadingHTTPServer((args.listen, args.port), handler(None, args.port))
    except OSError as error:
        if error.errno not in (errno.EADDRINUSE,10048):
            print(f'Could not start the local server: {error}', flush=True)
            return 1
        existing = None if lan else running_instance(args.port)
        expected = (Path(args.data_dir) / 'homestay.sqlite3').resolve()
        if existing and Path(existing['database']).resolve() == expected:
            print(f'HomeStay is already running. Reopening {url}\nDatabase: {expected}\nKeep the original launcher window open.', flush=True)
            if not args.no_browser: webbrowser.open(url)
            return 0
        if existing:
            print(f'Another HomeStay folder is already running at {url}\nRunning database: {existing["database"]}\nThis folder would use: {expected}\nClose the other launcher with Ctrl+C before starting this folder. No data was changed.', flush=True)
        else:
            print(f'Port {args.port} is already in use by another program or an older HomeStay copy.\nClose its launcher with Ctrl+C, then try again. No data was changed.', flush=True)
        return 1
    try:
        books = Books(args.data_dir)
        access = None
        if lan:
            from nas_auth import Access
            access = Access(books.directory)
    except (OSError,sqlite3.Error,RuntimeError,ValueError) as error:
        server.server_close()
        print(f'Could not open the database: {error}',flush=True)
        return 1
    server.RequestHandlerClass = handler(books, args.port, origin, access)
    if os.environ.get('HOMESTAY_RELEASE'):
        # Drain active requests before a managed release switch.
        server.daemon_threads = False
    if access and not access.credentials:
        print('First start: open /login. The one-time setup key is in data/setup-key.txt. Set the household password yourself. No records are accessible before sign-in.', flush=True)
    print(f'HomeStay: {url}\nDatabase: {books.path}\nAutomatic backups: {books.backups}\nKeep this window open. Press Ctrl+C to stop.', flush=True)
    if not args.no_browser and not lan: webbrowser.open(url)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()
    return 0


if __name__ == '__main__': raise SystemExit(main())
