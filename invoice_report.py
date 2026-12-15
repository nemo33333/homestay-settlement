"""Read a single Laptex invoice using local Poppler and Tesseract tools."""
import csv
from datetime import date
from decimal import Decimal
import io
from pathlib import Path
import re
import shutil
import subprocess
import threading

MAX_BYTES = 10_000_000
SCAN_LOCK = threading.Lock()
MONEY = r'(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}'
ITEMS = (
    (r'fitted\s+sheet|TC[O0]2/M/OTR', 'Fitted sheet', 'Queen · 152 × 198 × 25 cm'),
    (r'duvet\s+cover|TC[O0]2/M/DCQ', 'Duvet cover', 'Queen · 221 × 228 cm'),
    (r'pillow\s*case|TC[O0]2/M2030', 'Pillowcase', '51 × 76 cm'),
    (r'bath\s+towel|TP2754/12', 'Towel', 'Bath towel · 69 × 137 cm'),
    (r'mattress\s+protect|pillow\s+protect', 'Protector', ''),
    (r'\bduvet\b', 'Duvet', 'Queen · 218 × 226 cm · 180 gsm'),
    (r'\bpillow\b', 'Pillow', '48 × 74 cm · 800 g'),
)


def executable(name):
    binary = shutil.which(name)
    if not binary:
        path = Path('/opt/homebrew/bin') / name
        binary = str(path) if path.is_file() else None
    if not binary:
        raise ValueError('PDF import needs Poppler and Tesseract on the HomeStay server.')
    return binary


def run(tool, args, payload, timeout=20):
    try:
        return subprocess.run(
            [executable(tool), *args], input=payload, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=timeout, check=True
        ).stdout
    except (OSError, subprocess.TimeoutExpired, subprocess.CalledProcessError):
        raise ValueError('Could not read this PDF. Try a clearer, single-page invoice.') from None


def decode_scan(tsv):
    """Reassemble sparse OCR words on each visual line."""
    rows = []
    reader = csv.DictReader(io.StringIO(tsv), delimiter='\t')
    for word in reader:
        if word.get('level') != '5' or not word.get('text'):
            continue
        x, y, height = (int(word[key]) for key in ('left', 'top', 'height'))
        middle = y + height / 2
        line = next((cells for baseline, cells in rows if abs(baseline - middle) < 14), None)
        if line is None:
            line = []
            rows.append((middle, line))
        line.append((x, word['text']))
    return '\n'.join(' '.join(text for _, text in sorted(cells)) for _, cells in sorted(rows))


def cents(token):
    return int(Decimal(token.replace(',', '')) * 100)


def parse_invoice(text):
    # Quotations can list the same products as an invoice and are never receipts.
    if re.search(r'\bquotation\b|pleased to offer', text, re.I):
        raise ValueError('This document is a quotation. Choose the final invoice.')
    no = re.search(r'\bNO[.:—+\s]*(?:_[:\s]*)?((?:CT|CM)\d{4,9})\b', text, re.I)
    dated = re.search(r'\bDATE[.:+\s]*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(20\d\d)\b', text, re.I)
    payable = re.search(r'\bTOTAL PAYABLE(?: INCL\.? SST)?[^\n\d]*(' + MONEY + r')\b', text, re.I)
    if not (re.search(r'\bLAP[T7]EX\b', text, re.I) and no and dated and payable and re.search(r'\bINVOICE\b', text, re.I)):
        raise ValueError('Could not verify the Laptex invoice number, date and payable total.')
    day, month, year = map(int, dated.groups())
    try:
        invoice_date = date(year, month, day).isoformat()
    except ValueError:
        raise ValueError('The invoice date could not be read.') from None
    reference = no[1].upper()
    starts = list(re.finditer(r'^([^\n]*?\b(\d{1,5})\.?\s*PCS\.?\s+(' + MONEY + r')\b[^\n]*)', text, re.M | re.I))
    if not starts:
        raise ValueError('No readable product lines were found on this invoice.')
    lines, calculated = [], []
    for index, match in enumerate(starts):
        end = starts[index + 1].start() if index + 1 < len(starts) else payable.start()
        description = (match[1] + '\n' + text[match.end():end]).splitlines()[:5]
        item = next(((name, size) for pattern, name, size in ITEMS if re.search(pattern, '\n'.join(description), re.I)), None)
        if not item:
            raise ValueError('A product line could not be identified. Use the manual purchase form.')
        name, size = item
        # Keep the printed dimensions if they differ from the known catalogue line.
        dimensions = re.search(r'\b(\d{2,3})\s*[X×]\s*(\d{2,3})(?:\s*[X×]\s*(\d{2,3}))?\s*CM\b', '\n'.join(description), re.I)
        if dimensions:
            observed = ' × '.join(n for n in dimensions.groups() if n)
            if observed not in size:
                size = observed + ' cm'
        qty = int(match[2])
        if qty < 1:
            raise ValueError('An invoice line has an unreadable quantity.')
        amounts = re.findall(MONEY, match[1])
        calculated.append(qty * cents(match[3]))
        lines.append(dict(
            id=f'invoice:laptex:{reference}:{index + 1}', date=invoice_date, name=name, spec=size,
            qty=qty, amount=cents(amounts[-1]), supplier='Laptex', reference=reference
        ))
    total = cents(payable[1])
    if sum(line['amount'] for line in lines) != total:
        if sum(calculated) != total:
            raise ValueError('The product amounts do not add up to the invoice total. Use the manual purchase form.')
        for line, amount in zip(lines, calculated):
            line['amount'] = amount
    return {'format': 'homestay-inventory-invoices', 'version': 1, 'lines': lines}


def read(payload):
    if not payload.startswith(b'%PDF-') or len(payload) > MAX_BYTES:
        raise ValueError('Choose a PDF invoice under 10 MB.')
    if not SCAN_LOCK.acquire(blocking=False):
        raise ValueError('Another invoice is being read. Try again in a moment.')
    try:
        info = run('pdfinfo', ['-'], payload, 8).decode(errors='replace')
        pages = re.search(r'^Pages:\s+(\d+)', info, re.M)
        if not pages or pages[1] != '1':
            raise ValueError('Choose a single-page invoice PDF.')
        text = run('pdftotext', ['-layout', '-', '-'], payload, 8).decode(errors='replace')
        if text.strip():
            try:
                return parse_invoice(text)
            except ValueError as error:
                if 'quotation' in str(error):
                    raise
        image = run('pdftoppm', ['-f', '1', '-l', '1', '-scale-to', '2400', '-png', '-singlefile', '-'], payload)
        for mode in ('11', '6'):
            tsv = run('tesseract', ['stdin', 'stdout', '--psm', mode, 'tsv'], image, 35).decode(errors='replace')
            try:
                return parse_invoice(decode_scan(tsv))
            except ValueError as error:
                if mode == '6' or 'quotation' in str(error):
                    raise
    finally:
        SCAN_LOCK.release()
