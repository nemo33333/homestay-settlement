"""Extract only reservation identity and unit fields; prices never enter this path."""
import io
from vendor import xlrd

HEADERS = ('Book Number', 'Guest Name(s)', 'Check-in', 'Check-out', 'Status', 'Rooms', 'Unit type')


def read(payload):
    if not 0 < len(payload) <= 10000000:
        raise ValueError('Choose a Booking.com .xls report under 10 MB.')
    book = None
    try:
        book = xlrd.open_workbook(file_contents=payload, on_demand=True, logfile=io.StringIO())
        if not book.nsheets: raise ValueError('The workbook has no reservation sheet.')
        sheet = book.sheet_by_index(0)
        if not 1 <= sheet.nrows <= 20001 or sheet.ncols > 64:
            raise ValueError('Use a report with up to 20,000 reservations and 64 columns.')
        names = [str(v).strip() for v in sheet.row_values(0)]
        if any(names.count(name) != 1 for name in HEADERS):
            raise ValueError('Use the Booking.com reservation export with Book Number, stay dates, Rooms and Unit type.')
        columns = [names.index(name) for name in HEADERS]
        rows = [list(HEADERS)]
        for index in range(1, sheet.nrows):
            values = []
            for name, column in zip(HEADERS, columns):
                cell = sheet.cell(index, column)
                if cell.ctype == xlrd.XL_CELL_DATE:
                    value = xlrd.xldate_as_datetime(cell.value, book.datemode).date().isoformat()
                elif cell.ctype == xlrd.XL_CELL_NUMBER:
                    value = str(int(cell.value)) if cell.value.is_integer() else str(cell.value)
                else:
                    value = str(cell.value).strip()
                if len(value) > 1000: raise ValueError('A reservation field exceeds the supported length.')
                values.append(value)
            if any(values): rows.append(values)
        return rows
    except (ValueError, xlrd.XLRDError) as error:
        if isinstance(error, ValueError): raise
        raise ValueError('Could not read this .xls report. Export it again from Booking.com; password-protected files are unsupported.') from None
    except Exception:
        raise ValueError('Invalid or unsupported .xls file. Choose the original Booking.com reservation export.') from None
    finally:
        if book: book.release_resources()
