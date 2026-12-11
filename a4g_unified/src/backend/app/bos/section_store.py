"""Read the local Excel snapshot from its SQL tables in original workbook order."""
import base64
import gzip
import hashlib
import json
import sqlite3
from contextlib import closing
from functools import lru_cache
from itertools import groupby
from pathlib import Path


def wire(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def identifier(name):
    return '"' + name.replace('"', '""') + '"'


def section_bytes(path):
    path = Path(path)
    if path.suffix != '.sqlite3':
        return path.read_bytes()
    stat = path.stat()
    return _read_cached(path, stat.st_ino, stat.st_size, stat.st_mtime_ns)


@lru_cache(maxsize=1)
def _read_cached(path, inode, size, mtime):
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as db:
        return wire(unpack(db))


def unpack(db):
    version, sources, domain = db.execute('SELECT version,sources,domain_sha FROM batch').fetchone()
    tables, pool, seen = [], [], {}
    # Preserve the original compressed transport across Python/zlib versions.
    # Values are selected from the business tables; only an identical series reuses an encoding.
    encodings = dict(db.execute('SELECT digest,gzip FROM wire_encodings'))

    def index_series(spans, periods):
        signature = wire(spans)
        key = (periods, signature)
        if key in seen:
            return seen[key]
        if spans[0][0] != 1 or spans[-1][1] != periods or any(
            a[1] + 1 != b[0] for a, b in zip(spans, spans[1:])
        ):
            raise ValueError('断面时点区间不完整')
        if len(spans) == 1:
            packed = {'constant': spans[0][2]}
            # In the original wire format constant series of different lengths share a slot.
            key = ('constant', wire(spans[0][2]))
        else:
            values = [value for first,last,value in spans for _ in range(last-first+1)]
            raw = wire(values)
            encoded = encodings.get(hashlib.sha256(raw).hexdigest())
            if encoded is None:
                encoded = base64.b64encode(gzip.compress(raw, compresslevel=5, mtime=0)).decode()
            packed = {'gzip': encoded}
        if key not in seen:
            seen[key] = len(pool)
            pool.append(packed)
        return seen[key]

    for name, meta in db.execute('SELECT sql_name,definition FROM sheets ORDER BY sheet_no'):
        t = json.loads(meta)
        records = t['records'] = []
        relation = identifier(name)
        if t['periods']:
            rows = db.execute(f'SELECT source_row,element_id,name,field,first_tick,last_tick,value,is_bool '
                              f'FROM {relation} ORDER BY source_row,first_tick')
            by_id = {}
            fields = {f['key']: i for i,f in enumerate(t['fields'])}
            for (row,eid,label,field), group in groupby(rows, lambda r:r[:4]):
                spans = [(a,b,bool(v) if flag else v) for *_,a,b,v,flag in group]
                if eid not in by_id:
                    by_id[eid] = {'id':eid,'name':label,'series':[]}
                    records.append(by_id[eid])
                by_id[eid]['series'].append([fields[field],row,index_series(spans,t['periods'])])
        else:
            for row, eid, label, flags, *values in db.execute(f'SELECT * FROM {relation} ORDER BY _source_row'):
                for i in json.loads(flags):
                    values[i] = bool(values[i])
                records.append({'id':eid,'name':label,'row':row,'values':values})
        tables.append(t)
    return {'version':version,'sources':json.loads(sources),'tables':tables,'series':pool,'domainSha256':domain}
