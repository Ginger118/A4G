"""Install the supplied workbooks as a new SQLite snapshot without overwriting an existing batch."""
import argparse
import base64
import gzip
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from contextlib import closing
from itertools import groupby
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src/backend'))
from app.bos.section_store import identifier, unpack, wire
from import_sections import build


def install(data, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    expected = hashlib.sha256(wire(data)).hexdigest()
    if destination.exists():
        with closing(sqlite3.connect(destination.resolve().as_uri()+'?mode=ro',uri=True)) as db:
            if hashlib.sha256(wire(unpack(db))).hexdigest() == expected:
                return expected
        raise FileExistsError('目标已有其他批次，请另选文件名以保留上一版')
    handle, tmp = tempfile.mkstemp(dir=destination.parent)
    os.close(handle)
    try:
        with closing(sqlite3.connect(tmp)) as db, db:
            db.executescript("""
                CREATE TABLE batch(version INTEGER, sources TEXT, domain_sha TEXT);
                CREATE TABLE sheets(sheet_no INTEGER PRIMARY KEY,sql_name TEXT UNIQUE,definition TEXT);
                CREATE TABLE wire_encodings(digest TEXT PRIMARY KEY,gzip TEXT);
            """)
            db.execute('INSERT INTO batch VALUES (?,?,?)',(data['version'],wire(data['sources']).decode(),data['domainSha256']))
            spans = {}
            for i, packed in enumerate(data['series']):
                if 'constant' in packed:
                    continue
                raw = gzip.decompress(base64.b64decode(packed['gzip']))
                db.execute('INSERT INTO wire_encodings VALUES (?,?)',(hashlib.sha256(raw).hexdigest(),packed['gzip']))
                first = 1
                spans[i] = []
                for (_,v), values in groupby(json.loads(raw),lambda x:(type(x),x)):
                    end = first + sum(1 for _ in values) - 1
                    spans[i].append((first,end,v,isinstance(v,bool)))
                    first = end+1
            occupied = {'batch','sheets','wire_encodings'}
            for ti,t in enumerate(data['tables']):
                base = t['table'] or 'sheet'
                name = base
                index = 1
                while name.casefold() in occupied:
                    index += 1
                    name = f'{base}__{index}'
                occupied.add(name.casefold())
                sql = identifier(name)
                db.execute('INSERT INTO sheets VALUES (?,?,?)',(ti,name,wire({k:v for k,v in t.items() if k!='records'}).decode()))
                if t['periods']:
                    db.execute(f'CREATE TABLE {sql}(source_row INTEGER,element_id TEXT,name TEXT,field TEXT,'
                               'first_tick INTEGER,last_tick INTEGER,value,is_bool INTEGER,PRIMARY KEY(source_row,first_tick)) WITHOUT ROWID')
                    for r in t['records']:
                        for fi,row,ref in r['series']:
                            prefix=(row,r['id'],r['name'],t['fields'][fi]['key'])
                            intervals = spans.get(ref)
                            if intervals is None:
                                v=data['series'][ref]['constant']
                                intervals=[(1,t['periods'],v,isinstance(v,bool))]
                            db.executemany(f'INSERT INTO {sql} VALUES (?,?,?,?,?,?,?,?)',(prefix+span for span in intervals))
                    db.execute(f'CREATE INDEX {identifier("ix_snapshot_"+str(ti))} ON {sql}(element_id,field,first_tick)')
                else:
                    columns = [identifier(f['key']) for f in t['fields']]
                    db.execute(f'CREATE TABLE {sql}(_source_row INTEGER PRIMARY KEY,_element_id TEXT,_name TEXT,'
                               f'_bool_indices TEXT,{",".join(columns)})')
                    placeholders = ','.join('?' for _ in range(4+len(columns)))
                    for r in t['records']:
                        values=r['values']
                        db.execute(f'INSERT INTO {sql} VALUES ({placeholders})',
                                   (r['row'],r['id'],r['name'],json.dumps([i for i,v in enumerate(values) if isinstance(v,bool)]),*values))
            if db.execute('PRAGMA integrity_check').fetchone() != ('ok',):
                raise ValueError('SQLite 完整性校验失败')
            if hashlib.sha256(wire(unpack(db))).hexdigest() != expected:
                raise ValueError('SQL 回读与工作簿编译结果不一致，停止安装')
        os.link(tmp,destination)
        return expected
    finally:
        Path(tmp).unlink(missing_ok=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('domain', type=Path)
    parser.add_argument('database', type=Path)
    args=parser.parse_args()
    print(install(build(args.folder,args.domain),args.database))
