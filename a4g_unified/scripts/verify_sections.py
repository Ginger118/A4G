"""Cross-check compiled records against independently read workbook cells."""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path

from openpyxl import load_workbook


def verify(folder, domain, output):
    data = json.loads(output.read_text())
    with domain.open('rb') as file:
        assert hashlib.file_digest(file, 'sha256').hexdigest() == data['domainSha256']
    curves = [item['constant'] if 'constant' in item else json.loads(
        gzip.decompress(base64.b64decode(item['gzip']))) for item in data['series']]
    sheets = cells = records = slots = 0
    for source in data['sources']:
        path = folder / source['file']
        with path.open('rb') as file:
            assert hashlib.file_digest(file, 'sha256').hexdigest() == source['sha256']
        book = load_workbook(path, read_only=True, data_only=True)
        try:
            tables = [t for t in data['tables'] if t['source'] == source['id']]
            assert [t['sheet'] for t in tables] == book.sheetnames
            for table in tables:
                sheet = book[table['sheet']]
                sheet.reset_dimensions()
                rows = sheet.values
                header = next(rows)
                timed = table['periods']
                assert not timed or list(map(int, header[3:])) == list(range(1,timed+1))
                start = 2
                if not timed and source['id'] != 'dynamic':
                    next(rows)
                    start = 3
                if timed:
                    indexed = {row: (r, field, curve) for r in table['records'] for field,row,curve in r['series']}
                    assert len(indexed) == sum(len(r['series']) for r in table['records'])
                    slots += len(indexed) * timed
                else:
                    indexed = {r['row']: r for r in table['records']}
                if not indexed:
                    assert next(rows, None) is None
                for row_no, raw in zip(range(start,start+2),rows):
                    if timed:
                        record, fi, si = indexed[row_no]
                        assert str(raw[0]) == record['id'] and raw[2] == table['fields'][fi]['key']
                        expected = curves[si]
                        expected = expected if isinstance(expected,list) else [expected] * timed
                        actual = list(raw[3:]) + [None] * (timed-len(raw[3:]))
                    else:
                        expected = indexed[row_no]['values']
                        actual = list(raw) + [None] * (len(expected)-len(raw))
                    assert len(actual) == len(expected), (source['id'], sheet.title, row_no)
                    for col, (a,b) in enumerate(zip(actual,expected)):
                        assert a == b, (source['id'],sheet.title,row_no,col)
                    cells += len(actual)
                records += len(indexed)
                sheets += 1
        finally:
            book.close()
    print(f'{sheets} sheets, {records} exported rows, {slots} time slots, {cells} independently checked cells.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    for arg in ('folder', 'domain', 'output'):
        cli.add_argument(arg, type=Path)
    args = cli.parse_args()
    verify(args.folder,args.domain,args.output)
