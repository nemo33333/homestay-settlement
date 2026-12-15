"""Run only complete, explicitly requested releases. No Docker socket or Git credentials."""
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit


RELEASES = Path(__file__).resolve().parent
STATE = Path('/update-state')
DATA = Path('/data')
PORT = 9842
STOP = threading.Event()


def revision(path):
    if not path.exists():
        return None
    value = path.read_text().strip()
    if not re.fullmatch('[0-9a-f]{40}', value):
        raise ValueError('Invalid release marker')
    return value


def mark(name, value):
    tmp = STATE / (name + '.tmp')
    tmp.write_text(value + '\n')
    tmp.replace(STATE / name)


def ready(release):
    http = HTTPConnection('127.0.0.1', PORT, timeout=1)
    try:
        origin = urlsplit(os.environ['HOMESTAY_ORIGIN'])
        http.request('GET', '/health', headers={'Host': origin.netloc})
        response = http.getresponse()
        return response.status == 200 and json.load(response) == {'status': 'ok', 'release': release}
    except (OSError, ValueError, HTTPException):
        return False
    finally:
        http.close()


def stop(process):
    if process and process.poll() is None:
        process.send_signal(signal.SIGINT)
        try:
            process.wait(timeout=25)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def preflight(release):
    target = RELEASES / release
    files = ['server.py', 'booking_report.py', 'invoice_report.py', 'nas_auth.py', 'vendor/xlrd/__init__.py']
    files += ['app/' + name for name in ('index.html', 'app.js', 'style.css', 'core.js', 'csv-import.js',
             'storage.js', 'i18n.js', 'excel.js', 'template.js', 'vendor/jszip.min.js', 'login.html', 'login.js', 'login.css')]
    if (not target.is_dir() or target.is_symlink() or any(p.is_symlink() for p in target.rglob('*'))
            or any(not (target / f).is_file() or not (target / f).stat().st_size for f in files)):
        raise ValueError('Incomplete release')
    subprocess.run([sys.executable, '-B', '-c',
                    'import sys, server, invoice_report, booking_report, nas_auth; server.check_books(sys.argv[1])',
                    str(DATA)], cwd=target, check=True, timeout=20)


def start(release):
    child = subprocess.Popen([sys.executable, '-B', 'server.py', '--listen', '0.0.0.0', '--port', str(PORT),
                              '--data-dir', str(DATA), '--no-browser'], cwd=RELEASES / release,
                             env={**os.environ, 'HOMESTAY_RELEASE': release})
    deadline = time.monotonic() + 15
    try:
        while not STOP.wait(.2) and child.poll() is None and time.monotonic() < deadline:
            if ready(release):
                return child
    except Exception:
        stop(child)
        raise
    stop(child)
    raise RuntimeError('Release failed its startup health check')


def run():
    active = revision(STATE / 'active')
    previous = revision(STATE / 'previous')
    requested = None
    child = None
    try:
        while not STOP.is_set():
            if child and child.poll() is not None:
                raise RuntimeError('HomeStay stopped unexpectedly')
            request = RELEASES / 'requested'
            try:
                token = request.stat().st_mtime_ns
            except OSError:
                token = None
            if token != requested or not child:
                requested = token
                try:
                    desired = revision(request)
                    if not desired:
                        raise ValueError('Missing release')
                except (ValueError, OSError):
                    if not active:
                        raise
                    print('Invalid release request, keeping active version', flush=True)
                    desired = active
                if not child or desired != active:
                    running = child
                    try:
                        preflight(desired)
                        mark('checking', desired)
                        if STOP.is_set():
                            break
                        stop(child)
                        child = None
                        child = start(desired)
                        if active and active != desired:
                            mark('previous', active)
                            previous = active
                        mark('active', desired)
                        active = desired
                        print('HomeStay ready', active, flush=True)
                    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError) as error:
                        if STOP.is_set():
                            break
                        print('Release failed', desired, type(error).__name__, flush=True)
                        if child and child is not running:
                            stop(child)
                            child = None
                        if not child:
                            fallback = active if active != desired else previous
                            if not fallback:
                                raise
                            preflight(fallback)
                            child = start(fallback)
                            active = fallback
                            mark('active', active)
                            print('Restored HomeStay', active, flush=True)
                        mark('failed', desired)
            if not child:
                raise RuntimeError('Run the source helper before starting HomeStay')
            STOP.wait(2)
    finally:
        stop(child)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: STOP.set())
    signal.signal(signal.SIGINT, lambda *_: STOP.set())
    run()
