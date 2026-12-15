"""Synthetic receipt text exercises parsing without an OCR dependency."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from invoice_report import parse_invoice

INVOICE = """LAPTEX INVOICE
NO. CT00042
DATE 03/09/2026
1 SAMPLE-01 7 PCS 12.34 86.38
BATH TOWEL 60X130CM
TOTAL PAYABLE INCL. SST 86.38"""


class InvoiceTest(unittest.TestCase):
    def test_preserves_invoice_identity_and_minor_units(self):
        row, = parse_invoice(INVOICE)['lines']
        self.assertEqual(
            (row['id'], row['date'], row['name'], row['qty'], row['amount']),
            ('invoice:laptex:CT00042:1', '2026-09-03', 'Towel', 7, 8638)
        )

    def test_declines_quotes_and_mismatched_totals(self):
        with self.assertRaisesRegex(ValueError, 'quotation'):
            parse_invoice(INVOICE.replace('INVOICE', 'QUOTATION'))
        with self.assertRaisesRegex(ValueError, 'do not add up'):
            parse_invoice(INVOICE.replace('SST 86.38', 'SST 76.38'))


if __name__ == '__main__':
    unittest.main()
