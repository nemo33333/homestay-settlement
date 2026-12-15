import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('server', Path(__file__).resolve().parents[1] / 'server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class StorageTest(unittest.TestCase):
    def test_review_local_storage_and_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            books = server.Books(directory)
            stay = {'sourceKey': 'Booking.com:LATE', 'checkin': '2026-11-30', 'checkout': '2026-12-03'}
            data = {'format': 'homestay-settlement', 'version': 7, 'units': ['B-202'], 'inactiveUnits': [],
                    'bookings': [], 'incomeBasis': 'checkin', 'expenses': [], 'settlementPayments': [],
                    'review': {'checks': [{'month': '2026-11', 'item': 'Extras'}],
                               'payouts': [dict(stay, guest='Example', listing='2 B-202')]}}
            books.save(data, 0)
            self.assertEqual(server.Books(directory).read()['data'], data)
            data['bookings'].append(dict(stay, id='one', guest='Example', channel='Booking.com', unit='B-202',
                                         receivedBy='Partner B', amount=42000, extra=0, extraNote=''))
            with self.assertRaises(ValueError):
                books.save(data, 1)
            data['review']['payouts'] = [dict(stay, amount=0)]
            data['inventory'] = {'items': [], 'events': []}
            books.save(data, 1)
            self.assertEqual(server.Books(directory).read()['data'], data)
            with self.assertRaises(ValueError):
                books.save(dict(data, review={'payouts': []}), 2)
            for review in [{'checks': [{'month': '2026-13', 'item': 'Extras'}]},
                           {'checks': data['review']['checks'] * 2}, {'payouts': data['review']['payouts'] * 2},
                           {'payouts': [dict(stay, amount=1.5)]}, {'payouts': [dict(stay, amount=42000)]},
                           {'payouts': [dict(stay, amount=1, checkout='2026-12-04')]}]:
                with self.assertRaises(ValueError):
                    books.save(dict(data, review={**data['review'], **review}), 2)
            with self.assertRaises(ValueError):
                books.save(dict(data, version=6), 2)
            self.assertEqual(books.read()['revision'], 2)

    def test_disk_restart_conflicts_and_safety_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            books = server.Books(directory)
            data = {'format':'homestay-settlement','version':5,'units':['Test'],'inactiveUnits':[],'incomeBasis':'checkin','bookings':[],'expenses':[],'settlementPayments':[]}
            self.assertIsNone(books.read()['data'])
            books.save(data, 0)
            self.assertEqual(server.Books(directory).read()['data'], data)
            data2 = json.loads(json.dumps(data)); data2['units'].append('New')
            books.save(data2, 1)
            with self.assertRaises(FileExistsError): books.save(data, 1)
            self.assertEqual(books.read()['data'], data2)
            snapshots = sorted(books.backups.glob('*.sqlite3'), key=lambda p:p.stat().st_mtime)
            self.assertEqual(len(snapshots), 2)
            with sqlite3.connect(snapshots[-1]) as backup:
                payload = backup.execute('SELECT payload FROM books').fetchone()[0]
            self.assertEqual(json.loads(payload), data)
            bad = json.loads(json.dumps(data)); bad['incomeBasis'] = 'invalid'
            with self.assertRaises(ValueError): books.save(bad, 2)
            self.assertEqual(books.read()['revision'], 2)


if __name__ == '__main__': unittest.main()
