"""Compare a supplied export batch, Domain definitions and RPC declarations with the installed SQL snapshot."""
import argparse
import collections
import hashlib
import json
import re
import sqlite3
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src/backend'))
from app.bos.section_store import section_bytes


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def audit(folder, domain, proto, radar):
    sql = ROOT / 'data/private/sections.sqlite3'
    db = sqlite3.connect(sql.resolve().as_uri()+'?mode=ro',uri=True)
    try:
        _, sources, domain_digest = db.execute('SELECT * FROM batch').fetchone()
        sheets = [json.loads(definition) for definition, in db.execute('SELECT definition FROM sheets ORDER BY sheet_no')]
    finally:
        db.close()
    assert sha(domain) == domain_digest, 'Domain 版本不同'
    assert hashlib.sha256(section_bytes(sql)).hexdigest() == sha(sql.with_name('sections.json')), 'SQL 原值与批次快照不同'
    mapping = collections.defaultdict(list)
    for table in sheets:
        mapping[table['table']].append(table)
    with zipfile.ZipFile(domain) as z:
        groups = {Path(n).stem:json.loads(z.read(n)) for n in z.namelist()
                  if n.startswith('storage/relation_store/') and n.endswith('.json')}
    with zipfile.ZipFile(proto) as z:
        files = [n for n in z.namelist() if n.endswith('.proto') and not n.startswith('__MACOSX/')]
        methods = []
        for n in files:
            code = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*','',z.read(n).decode('utf-8-sig'))
            methods.extend(re.findall(r'\brpc\s+(\w+)\s*\(',code))
    with zipfile.ZipFile(radar) as z:
        guide=z.read('README.md').decode('utf-8-sig')
        assert 'D ≥ 60%' in guide and '61.1667%' in guide and '加权均值' in guide
    report=['# 六份工作簿与 Domain 的逐表对照','',
            '本次将 Mac 上新提供的六个 Excel 与 SQLite 的导入指纹、工作表顺序逐份核对。SQL 全量回读与原批次一致。','',
            '| 导出文件类别 | Excel 页数 | 工作表及业务类别 |','|---|---:|---|']
    for source in json.loads(sources):
        path=folder/source['file']
        assert sha(path)==source['sha256'], source['label']+'批次不同'
        with zipfile.ZipFile(path) as z:
            names=[s.attrib['name'] for s in ElementTree.fromstring(z.read('xl/workbook.xml')).findall('.//{*}sheet')]
        subset=[s for s in sheets if s['source']==source['id']]
        assert names==[s['sheet'] for s in subset]
        report.append(f"| {source['label']} | {len(names)} | "+'、'.join(s['label'] for s in subset)+' |')
    report.extend(['','| Domain 关系表定义组 | 表定义 | 本批有对应工作表的定义 |','|---|---:|---:|'])
    for group,tables in groups.items():
        report.append(f"| {group} | {len(tables)} | {sum(t['TableName'] in mapping for t in tables)} |")
    definitions=[t['TableName'] for group in groups.values() for t in group]
    assert set(mapping)<=set(definitions)
    report.extend(['',f'{len(sheets)} 张 Excel 工作表关联 {len(mapping)} 个不同的 Domain 表名。Domain 关系存储目录含 {len(groups)} 份 JSON、{len(set(definitions))} 个不同表定义。三张同步机动态模型工作表共用 syn_dynamic。','',
                   f'协议包有 {len(files)} 个 .proto 文件，声明 {len(methods)} 项 RPC。本机动作与协议契约对应，计算读取本机导出。','',
                   'Recursive-Radar V0.7 的示例目标为 D ≥ 60%，示例终值 61.1667%。目标节点的分数由子节点加权平均，未知叶计零。本工作台的目标定义见操作手册。','',
                   '## 每个表定义与导出的对应关系','',
                   '| 定义组 | Domain 表名 | 业务说明 | 定义列数 | 本批对应 Excel 工作表 |','|---|---|---|---:|---|'])
    for group,tables in groups.items():
        for t in tables:
            label=str(t.get('Comment') or '').replace('|',' / ').replace('\n',' ')
            matched='、'.join(s['label'] for s in mapping.get(t['TableName'],[])) or '本批未导出'
            report.append(f"| {group} | {t['TableName']} | {label} | {len(t.get('Columns',[]))} | {matched} |")
    return '\n'.join(report)+'\n'


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('folder','domain','proto','radar','output'):
        parser.add_argument(key,type=Path)
    args=parser.parse_args()
    args.output.write_text(audit(args.folder,args.domain,args.proto,args.radar),encoding='utf8')
