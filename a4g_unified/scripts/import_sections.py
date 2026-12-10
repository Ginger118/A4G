"""Compile six local BOS exports into a lossless, field-indexed browser dataset."""
import argparse
import base64
import gzip
import hashlib
import json
import math
import posixpath
import re
import tempfile
import zipfile
from functools import lru_cache
from pathlib import Path
from lxml import etree as XML

SOURCES = [
    ('identity', '基础信息', '基础信息断面.xlsx', 'ontology', ''),
    ('static', '静态参数', '静态数据断面.xlsx', 'static_model_parameter', '_para'),
    ('dynamic', '动态模型', '动态参数表.xlsx', 'dynamic_model_parameter', '_dynamic'),
    ('state', '要素状态', 'element_state_export_*.xlsx', 'state_slice', '_state'),
    ('system', '系统状态', '系统状态.xlsx', 'state_slice', '_state'),
    ('trading', '交易决策', 'trading_strategy_export_*.xlsx', 'trading_strategy', '_trading'),
]
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
REL = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
COL = re.compile('[A-Z]+')
def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

@lru_cache(maxsize=18000)
def column(letters):
    result = 0
    for ch in letters:
        result = result * 26 + ord(ch) - 64
    return result - 1

def cells(sheet, strings):
    for _, row in XML.iterparse(sheet, events=('end',), tag=NS+'row'):
        values = []
        for cell in row:
            index = column(COL.match(cell.get('r'))[0])
            kind = cell.get('t', 'n')
            node = cell.find(NS+'v')
            raw = node.text if node is not None else None
            if kind == 'inlineStr':
                value = ''.join(cell.itertext())
            elif raw is None:
                value = None
            elif kind == 's':
                value = strings[int(raw)]
            elif kind == 'b':
                value = raw == '1'
            elif kind == 'n':
                value = float(raw) if any(c in raw for c in '.eE') else int(raw)
                if not math.isfinite(value):
                    raise ValueError('非有限数值 '+cell.get('r'))
            else:
                value = raw
            if index > len(values):
                values.extend([None] * (index-len(values)))
            values.append(value)
        yield int(row.get('r')), values
        row.clear()
        while row.getprevious() is not None:
            del row.getparent()[0]

def workbook(z):
    strings = []
    if 'xl/sharedStrings.xml' in z.namelist():
        strings = [''.join(i.itertext()) for i in XML.fromstring(z.read('xl/sharedStrings.xml'))]
    links = {r.get('Id'):r.get('Target') for r in XML.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
    for tab in XML.fromstring(z.read('xl/workbook.xml')).findall('.//'+NS+'sheet'):
        path = posixpath.normpath(posixpath.join('xl',links[tab.get(REL)])).lstrip('/')
        with z.open(path) as sheet:
            yield tab.get('name'), cells(sheet,strings)

def compact(s):
    return s.replace('_','').casefold()

def build(folder, domain):
    tables, pool, seen, sources = [], [], {}, []
    with zipfile.ZipFile(domain) as z:
        definitions = {f:json.loads(z.read('storage/relation_store/'+f+'.json')) for *_,f,_ in SOURCES}
    families = {t['Comment'].removesuffix('表'):t['TableName'] for t in definitions['ontology']}
    def series(values):
        if all(x == values[0] and type(x) is type(values[0]) for x in values):
            key = ('constant',type(values[0]).__name__,values[0])
            if key not in seen:
                seen[key] = len(pool)
                pool.append({'constant':values[0]})
        else:
            raw = json.dumps(values, ensure_ascii=False, separators=(',',':'), allow_nan=False).encode()
            key = hashlib.sha256(raw).digest()
            if key not in seen:
                seen[key] = len(pool)
                pool.append({'gzip':base64.b64encode(gzip.compress(raw,compresslevel=5,mtime=0)).decode()})
        return seen[key]
    for role,title,pattern,group,suffix in SOURCES:
        matches = list(folder.glob(pattern))
        if len(matches)!=1:
            raise ValueError(f'{pattern} 匹配 {len(matches)} 份文件')
        path = matches[0]
        sources.append({'id':role,'label':title,'file':path.name,'sha256':digest(path)})
        by_name = {t['TableName']:t for t in definitions[group]}
        timed = role in ('state','system','trading')
        with zipfile.ZipFile(path) as z:
            for sheet, rows in workbook(z):
                kind = families.get(sheet.rsplit('-',1)[0],sheet)
                if role == 'dynamic':
                    kind = 'syn'  # This export contains three synchronous-machine model sheets.
                table = by_name.get(kind+suffix)
                columns = {compact(c['Field']):c for c in table['Columns']} if table else {}
                fields, by_field, records, indexed = [], {}, [], {}
                def field(label, description=None, parameter=False):
                    if label in by_field:
                        return by_field[label]
                    base = str(label).split('@@')[0]
                    if role=='dynamic':
                        base = {'设备ID':'element_id','模型ID':'model_id'}.get(base,base)
                    match = columns.get(compact(base))
                    binding = match['Field'] if match else None
                    status = '字段匹配' if match else '待核字段'
                    if not match and description and not parameter:
                        named = [c for c in columns.values() if c['Comment'].strip()==description.strip()]
                        if len(named)==1:
                            binding,status=named[0]['Field'],'源表头释义相同 · 候选'
                    if parameter:
                        binding = 'model_param_value' if 'modelparamvalue' in columns else None
                        status = '模型参数容器候选 · 成员名来自导出表头'
                    if role=='trading' and '@@' in str(label) and not match:
                        candidate = 'bid_price'
                        if kind=='battery_storage' and base.startswith(('charge','discharge')):
                            candidate = 'charge_bid_price' if base.startswith('charge') else 'discharge_bid_price'
                        if compact(candidate) in columns:
                            binding = candidate
                            status = '报价容器候选 · @@ 后为报价段，成员映射待核'
                    by_field[label] = len(fields)
                    fields.append({'key':label,'label':description or (match['Comment'] if match else label),
                                   'column':binding,'status':status})
                    return by_field[label]
                _,header = next(rows)
                periods = len(header)-3 if timed else 0
                if timed and any(str(v)!=str(i) for i,v in enumerate(header[3:],1)):
                    raise ValueError(sheet+' 时点序号不连续')
                if not timed:
                    labels = next(rows)[1] if role!='dynamic' else header
                    for i,key in enumerate(header):
                        field(key,labels[i] if i<len(labels) else None,role=='dynamic' and i>=4)
                for rownum,values in rows:
                    if not values or values[0] is None:
                        raise ValueError(f'{sheet} 第 {rownum} 行缺少实体键')
                    eid = str(values[0])
                    if timed:
                        if len(values)>len(header): raise ValueError(sheet+' 行宽超出表头')
                        values.extend([None]*(len(header)-len(values)))
                        if eid not in indexed:
                            indexed[eid]=len(records)
                            records.append({'id':eid,'name':values[1] or eid,'series':[]})
                        records[indexed[eid]]['series'].append([field(values[2]),rownum,series(values[3:])])
                    else:
                        values.extend([None]*(len(header)-len(values)))
                        records.append({'id':eid,'name':values[1] or '未命名','row':rownum,'values':values})
                tables.append({'source':role,'sheet':sheet,'family':kind,'domainGroup':group,'table':table['TableName'] if table else None,
                               'label':sheet.split('-')[0] if role=='dynamic' else (table['Comment'] if table else sheet),
                               'periods':periods,'fields':fields,'records':records})
                print(title,sheet.split('-')[0],len(records),len(fields),periods,flush=True)
    return {'version':1,'sources':sources,'tables':tables,'series':pool,'domainSha256':digest(domain)}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path);parser.add_argument('domain',type=Path);parser.add_argument('output',type=Path)
    args=parser.parse_args()
    data=build(args.folder,args.domain)
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile('w',dir=args.output.parent,delete=False) as f:
        json.dump(data,f,ensure_ascii=False,separators=(',',':'),allow_nan=False)
    Path(f.name).replace(args.output)
