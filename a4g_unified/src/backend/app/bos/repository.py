"""One persistent BOS catalog, account-scoped metadata and append-only observations."""
import hashlib
import json
from pathlib import Path

from .. import storage
from .installation import asset

DEMO_PROJECT='A4G-DEMO'
DEMO_SCENE='line-ratio'
CATEGORIES=('Ontology','Para','State','Dynamic','Trading','Indicator')


def init():
    source=asset('bos_catalog_seed.json', 'data/bos_catalog_seed.json')
    raw=source.read_bytes(); seed=json.loads(raw); digest=hashlib.sha256(raw).hexdigest()
    with storage.db() as con:
        con.executescript('''
            CREATE TABLE IF NOT EXISTS bos_fields(
                owner TEXT NOT NULL, field_key TEXT NOT NULL, definition TEXT NOT NULL,
                PRIMARY KEY(owner, field_key)
            );
            CREATE TABLE IF NOT EXISTS bos_operations(name TEXT PRIMARY KEY, definition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_observations(
                id INTEGER PRIMARY KEY, owner TEXT NOT NULL, field_key TEXT NOT NULL,
                project TEXT NOT NULL, scene TEXT NOT NULL, snapshot TEXT NOT NULL,
                device TEXT NOT NULL, value TEXT NOT NULL, unit TEXT,
                recorded_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS bos_observation_scope ON bos_observations
                (owner, field_key, project, scene, snapshot, device, id DESC);
            CREATE TABLE IF NOT EXISTS bos_models(model_id TEXT PRIMARY KEY, definition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_rpc_declarations(rpc_id TEXT PRIMARY KEY, definition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_business_categories(business_id TEXT PRIMARY KEY, ord INTEGER NOT NULL, definition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_action_contracts(action_id TEXT PRIMARY KEY, ord INTEGER NOT NULL, definition TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_catalog_meta(meta_key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_catalog_revision(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS bos_demo_migrations(owner TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner,version));
        ''')
        cols={r['name'] for r in con.execute('PRAGMA table_info(bos_observations)')}
        if 'source' not in cols: con.execute("ALTER TABLE bos_observations ADD COLUMN source TEXT NOT NULL DEFAULT 'local_manual'")
        if 'run_id' not in cols: con.execute('ALTER TABLE bos_observations ADD COLUMN run_id TEXT')
        con.execute('CREATE INDEX IF NOT EXISTS bos_observation_version ON bos_observations(owner,project,scene,snapshot,source,id)')
        con.execute('BEGIN IMMEDIATE')
        row=con.execute("SELECT value FROM bos_catalog_meta WHERE meta_key='seed_digest'").fetchone()
        if not row or row['value']!=digest:
            # Source declarations are global and versioned. Never replace account overrides or observations.
            con.executemany("INSERT INTO bos_fields VALUES ('',?,?) ON CONFLICT(owner,field_key) DO UPDATE SET definition=excluded.definition",
                            [(f['key'],storage.dumps(f)) for f in seed['fields']])
            con.executemany('INSERT INTO bos_models VALUES (?,?) ON CONFLICT(model_id) DO UPDATE SET definition=excluded.definition',
                            [(d['device_type'],storage.dumps(d)) for d in seed['models']])
            con.executemany('INSERT INTO bos_rpc_declarations VALUES (?,?) ON CONFLICT(rpc_id) DO UPDATE SET definition=excluded.definition',
                            [(r['id'],storage.dumps(r)) for r in seed['rpcs']])
            con.executemany('INSERT INTO bos_business_categories VALUES (?,?,?) ON CONFLICT(business_id) DO UPDATE SET ord=excluded.ord,definition=excluded.definition',
                            [(b['id'],i,storage.dumps(b)) for i,b in enumerate(seed['businesses'])])
            con.executemany('INSERT INTO bos_action_contracts VALUES (?,?,?) ON CONFLICT(action_id) DO UPDATE SET ord=excluded.ord,definition=excluded.definition',
                            [(a['id'],i,storage.dumps(a)) for i,a in enumerate(seed['actions'])])
            con.executemany('INSERT INTO bos_catalog_meta VALUES (?,?) ON CONFLICT(meta_key) DO UPDATE SET value=excluded.value',
                            [('seed_digest',digest),('meta',storage.dumps(seed['meta'])),('teaching_model',storage.dumps(seed['teaching_model']))])


def local_metadata(definition):
    key=definition['key']; device,cat,path=key.split('.',2)
    return {'id':f'{device}|{cat}|Local|{path}','device_type':device,'category':cat,'schema':'Local','json_path':path,
            'go_type':'local','state_class':{'Ontology':'B','Para':'B','State':'X','Indicator':'I'}.get(cat,'pending'),
            'state_class_status':'local_unverified','origin':'local','metadata_status':'local_manual','intent_enabled':True,
            'source':'本地字段','connects_to':[],'role':'value',**definition}


def merge_rows(rows):
    by_key={}
    for row in rows:
        d=json.loads(row['definition']);key=d['key']
        if row['owner']=='':
            by_key[key]=d
        else:
            base=by_key.get(key)
            # Existing overlays contain user editable values only. Preserve canonical source identity.
            if base:
                by_key[key]={**base,**{k:v for k,v in d.items() if k in ('label','aliases','unit','states','description','requires_unit','requires_state_map','value_type')},
                            'intent_enabled':True,'metadata_status':'account_override'}
            else:by_key[key]=local_metadata(d)
    return sorted(by_key.values(),key=lambda d:d['key'])


def fields(owner,con=None):
    if con is None:
        with storage.db() as con:return fields(owner,con)
    return merge_rows(con.execute("SELECT owner,definition FROM bos_fields WHERE owner IN ('',?) ORDER BY owner,field_key",(owner,)).fetchall())


def get_field(con,owner,key):
    rows=con.execute("SELECT owner,definition FROM bos_fields WHERE owner IN ('',?) AND field_key=? COLLATE NOCASE ORDER BY owner",(owner,key)).fetchall()
    result=merge_rows(rows)
    return result[0] if result else None


def definitions(table,con):
    # Tables are internal constants, not user-provided names.
    guard={'bos_models':'model_id','bos_rpc_declarations':'rpc_id','bos_business_categories':'ord','bos_action_contracts':'ord'}
    return [json.loads(r['definition']) for r in con.execute(f'SELECT definition FROM {table} ORDER BY {guard[table]}')]


def operations(con=None):
    if con is None:
        with storage.db() as con:return operations(con)
    return definitions('bos_rpc_declarations',con)


def actions(con=None):
    if con is None:
        with storage.db() as con:return actions(con)
    return definitions('bos_action_contracts',con)


def teaching_model(con=None):
    if con is None:
        with storage.db() as con:return teaching_model(con)
    return json.loads(con.execute("SELECT value FROM bos_catalog_meta WHERE meta_key='teaching_model'").fetchone()['value'])


def revision(owner,con=None):
    if con is None:
        with storage.db() as con:return revision(owner,con)
    digest=con.execute("SELECT value FROM bos_catalog_meta WHERE meta_key='seed_digest'").fetchone()['value']
    row=con.execute('SELECT revision FROM bos_catalog_revision WHERE owner=?',(owner,)).fetchone()
    observe=con.execute('SELECT COALESCE(MAX(id),0) AS seq FROM bos_observations WHERE owner=?',(owner,)).fetchone()['seq']
    return {'catalog_revision':digest+':'+str(row['revision'] if row else 0),'observation_revision':observe}


def save_field(owner,definition,create_only=False):
    key=definition['key']
    with storage.db() as con:
        con.execute('BEGIN IMMEDIATE')
        original=get_field(con,owner,key)
        if original and create_only:raise ValueError('字段键已存在，请填写新的字段键')
        if original:
            if original['key']!=key:raise ValueError('字段键已存在，请使用目录内的大小写')
            if original.get('read_only') or original['value_type']=='structured':raise ValueError('派生指标或结构化字段暂为只读')
            immutable=('value_type','requires_unit','requires_state_map')
            if any(original[name]!=definition[name] for name in immutable):raise ValueError('已存在字段的值类型及单位/状态校验要求不能变更')
            observed=con.execute("SELECT 1 FROM bos_observations WHERE owner=? AND field_key=? AND source='local_manual' LIMIT 1",(owner,key)).fetchone()
            if observed and any(original[name]!=definition[name] for name in ('unit','states')):raise ValueError('已有观测记录，请保留原单位和状态映射')
        definition['source']=original['source'] if original else '本地字段'
        con.execute('INSERT INTO bos_fields VALUES (?,?,?) ON CONFLICT(owner,field_key) DO UPDATE SET definition=excluded.definition',
                    (owner,key,storage.dumps(definition)))
        con.execute('INSERT INTO bos_catalog_revision VALUES (?,1) ON CONFLICT(owner) DO UPDATE SET revision=revision+1',(owner,))
        return get_field(con,owner,key)


def append_observation(owner,body,validate):
    data=body.model_dump()
    if data['project']==DEMO_PROJECT:raise ValueError('演示快照请通过统合编排的数据页创建版本；不能直接修改冻结快照')
    with storage.db() as con:
        con.execute('BEGIN IMMEDIATE')
        field=get_field(con,owner,data['field_key'])
        if field is None or field['key']!=data['field_key']:raise KeyError(data['field_key'])
        if field.get('read_only') or field['value_type']=='structured':raise ValueError('该字段暂不可手工录入')
        data['value']=validate(field,data['value'],data['unit'])
        data['unit']=field['unit']; timestamp=storage.now()
        row=con.execute('''INSERT INTO bos_observations(owner,field_key,project,scene,snapshot,device,value,unit,recorded_at,source)
               VALUES (?,?,?,?,?,?,?,?,?,'local_manual')''',
            (owner,data['field_key'],data['project'],data['scene'],data['snapshot'],data['device'],
             storage.dumps(data['value']),data['unit'],timestamp))
        return {**data,'id':row.lastrowid,'recorded_at':timestamp,'source':'local_manual'}


def decode(rows):
    return [{**dict(r),'value':json.loads(r['value'])} for r in rows]


def observations(owner,field_key,scope):
    return decode(storage.many('''SELECT id,field_key,project,scene,snapshot,device,value,unit,recorded_at,source,run_id
        FROM bos_observations WHERE owner=? AND field_key=? AND project=? AND scene=? AND snapshot=? AND device=?
        ORDER BY id DESC LIMIT 20''',(owner,field_key,*(scope[k] for k in ('project','scene','snapshot','device')))))


def latest_observations(owner,field_key):
    return decode(storage.many('''SELECT id,field_key,project,scene,snapshot,device,value,unit,recorded_at,source,run_id
        FROM (SELECT *, ROW_NUMBER() OVER(PARTITION BY project,scene,snapshot,device ORDER BY id DESC) AS rn
              FROM bos_observations WHERE owner=? AND field_key=?) WHERE rn=1 ORDER BY id DESC LIMIT 50''',(owner,field_key)))


def import_demo_snapshot(con,owner,version,rows,created):
    if con.execute('SELECT 1 FROM bos_demo_migrations WHERE owner=? AND version=?',(owner,version)).fetchone():return
    model=teaching_model(con)
    if not rows:raise ValueError('缺少待迁移的演示快照')
    con.executemany('''INSERT INTO bos_observations(owner,field_key,project,scene,snapshot,device,value,unit,recorded_at,source)
                      VALUES (?,?,?,?,?,?,?,?,?,'synthetic_teaching')''',
        [(owner,f['field_key'],DEMO_PROJECT,DEMO_SCENE,f'v{version}',r['line_id'],storage.dumps(r[f['key']]),f['unit'],created)
         for r in rows for f in model['fields']])
    con.execute('INSERT INTO bos_demo_migrations VALUES (?,?)',(owner,version))


def read_demo_snapshot(con,owner,version):
    model=teaching_model(con);m={f['field_key']:f['key'] for f in model['fields']}
    rows={}
    for r in con.execute('''SELECT field_key,device,value FROM bos_observations
        WHERE owner=? AND project=? AND scene=? AND snapshot=? AND source='synthetic_teaching' ORDER BY id''',
        (owner,DEMO_PROJECT,DEMO_SCENE,f'v{version}')):
        if r['field_key'] in m:rows.setdefault(r['device'],{'line_id':r['device']})[m[r['field_key']]]=json.loads(r['value'])
    if not rows or any(set(r)!={'line_id',*m.values()} for r in rows.values()):raise ValueError('统一数据库中的演示快照不完整')
    return list(rows.values())


def write_demo_indicators(con,owner,run):
    field=teaching_model(con)['indicator'];timestamp=storage.now()
    con.executemany('''INSERT INTO bos_observations(owner,field_key,project,scene,snapshot,device,value,unit,recorded_at,source,run_id)
        VALUES (?,?,?,?,?,?,?,?,?,'synthetic_calculated',?)''',
        [(owner,field['key'],DEMO_PROJECT,DEMO_SCENE,f"v{run['snapshot_version']}",r['line_id'],storage.dumps(r['loading_percent']),field['unit'],timestamp,run['id']) for r in run['metrics']])


def build_catalog(owner,con,include_rpc=True):
    f=fields(owner,con);devices=definitions('bos_models',con)
    found={d['device_type'] for d in devices}
    for row in f:
        k=row['device_type']
        if k not in found:devices.append({'device_type':k,'name':k,'origin':'local','layer':'L1'});found.add(k)
    meta=json.loads(con.execute("SELECT value FROM bos_catalog_meta WHERE meta_key='meta'").fetchone()['value'])
    counts={r['field_key']:r['n'] for r in con.execute('SELECT field_key,COUNT(*) AS n FROM bos_observations WHERE owner=? GROUP BY field_key',(owner,))}
    for row in f:row['observation_count']=counts.get(row['key'],0)
    business=definitions('bos_business_categories',con);a=actions(con)
    return {'fields':f,'devices':devices,'operations':operations(con) if include_rpc else [],'businesses':business,'actions':a,
            'indicators':[r for r in f if r['state_class']=='I'],'meta':meta,**revision(owner,con),
            'counts':{'source_fields':sum(r['origin']=='bos_source' for r in f),'fields':len(f),'models':len(devices),'rpcs':meta['rpcs'],'observations':sum(counts.values())}}


def catalog(owner):
    with storage.db() as con:
        con.execute('BEGIN')
        return build_catalog(owner,con)


def space(owner):
    """Database-derived view, not a stored or fabricated physical topology graph."""
    with storage.db() as con:
        con.execute('BEGIN'); data=build_catalog(owner,con,include_rpc=False)
        fields_by_device={}
        for f in data['fields']:fields_by_device.setdefault(f['device_type'],[]).append(f)
        nodes=[];edges=[]
        for d in data['devices']:
            ff=fields_by_device.get(d['device_type'],[]);cats=list(CATEGORIES)+sorted({f['category'] for f in ff}-set(CATEGORIES))
            groups=[[cat,[f['json_path'] for f in ff if f['category']==cat]] for cat in cats if any(f['category']==cat for f in ff)]
            nodes.append({'id':'model:'+d['device_type'],'layer':2,'name':d['name'],'groups':groups,'detail':f"实体类型 · {len(ff)} 个字段定义；并非实际设备实例或物理拓扑。"})
        for b in data['businesses']:
            aa=[a for a in data['actions'] if a['business_id']==b['id']]
            nodes.append({'id':'business:'+b['id'],'layer':1,'name':b['label'],'groups':[],'detail':b['description']+'；'+('已接入演示动作：'+' / '.join(a['label'] for a in aa) if aa else '实际动作契约待接入。')})
        for f in data['indicators']:
            nodes.append({'id':'metric:'+f['id'],'layer':0,'name':f['label'],'groups':[],'field_key':f['key'],'detail':f['description']})
        for key,name,detail in [('space','空间聚合指标','跨实体/区域聚合，尚未接入实际计算'),('time','时间聚合指标','跨时点/窗口聚合，尚未接入实际计算'),('spacetime','时空聚合指标','时空组合与目标评估，尚未接入实际计算')]:
            nodes.append({'id':'goal:'+key,'layer':0,'name':name,'groups':[],'detail':detail})
        byid={f['id']:f for f in data['fields']}; seen=set()
        def edge(fr,to,kind):
            if (fr,to,kind) not in seen:edges.append({'from':fr,'to':to,'kind':kind});seen.add((fr,to,kind))
        for a in data['actions']:
            for fid in a['reads']:
                f=byid.get(fid)
                if f:edge('model:'+f['device_type'],'business:'+a['business_id'],'演示动作读取')
            for fid in a['writes']:
                f=byid.get(fid)
                if f:
                    edge('business:'+a['business_id'],'model:'+f['device_type'],'演示指标写回')
                    if f['state_class']=='I':edge('business:'+a['business_id'],'metric:'+fid,'演示指标生成')
        data['graph']={'layers':['L3 目标与指标','L2 业务与动作','L1 实体与数据'],'nodes':nodes,'edges':edges}
        data['rpcs']=[]
        return data
