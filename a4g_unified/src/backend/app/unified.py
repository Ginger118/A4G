"""Isolated A4G integration: versioned teaching input, stepwise orchestration, shared trace."""
from __future__ import annotations
import csv
import io
import json
import math
from pathlib import Path
from typing import Literal
from .sessions import ensure_writable
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from PIL import Image, ImageDraw, ImageFont
import fitz
from . import storage as store
from .config import settings
from .bos import repository as bos

def init():
    with store.db() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS unified_versions(owner TEXT, version INTEGER, rows TEXT, created TEXT, PRIMARY KEY(owner,version));
        CREATE TABLE IF NOT EXISTS unified_runs(id TEXT PRIMARY KEY, owner TEXT, body TEXT);
        CREATE TABLE IF NOT EXISTS unified_project_layout(owner TEXT PRIMARY KEY, revision INTEGER, groups TEXT);
        """)
        con = db
        con.execute('BEGIN IMMEDIATE')
        for row in con.execute('SELECT owner,version,rows,created FROM unified_versions ORDER BY owner,version').fetchall():
            bos.import_demo_snapshot(con,row['owner'],row['version'],json.loads(row['rows']),row['created'])

def clean_rows(rows, model=None):
    if model is None:model=bos.teaching_model()
    fields=model['fields']
    if not 1 <= len(rows) <= 50: raise ValueError('演示表应包含1至50条线路')
    clean=[]; seen=set()
    for r in rows:
        key=r['line_id']
        if not isinstance(key,str) or not key or len(key)>20 or key in seen or not all(c.isascii() and (c.isalnum() or c in '-_') for c in key):
            raise ValueError('线路编号无效或重复')
        seen.add(key); item={'line_id':key}
        for f in fields:
            val=r[f['key']]
            if isinstance(val,bool) or not isinstance(val,(int,float)) or not math.isfinite(val) or not f['range']['min']<=val<=f['range']['max']:
                raise ValueError(f"{f['label']} 超出演示输入范围 {f['range']['min']}–{f['range']['max']} {f['unit']}")
            item[f['key']]=float(val)
        clean.append(item)
    return clean

def latest(owner):
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT * FROM unified_versions WHERE owner=? ORDER BY version DESC LIMIT 1',(owner,)).fetchone()
        if row is None:
            path=settings.root/'data/测试数据/线路运行样例.csv'
            with path.open(encoding="utf-8", newline="") as f:
                rows=clean_rows([{'line_id':r['line_id'],'active_power_mw':float(r['active_power_mw']),'limit_mw':float(r['limit_mw'])} for r in csv.DictReader(f)],bos.teaching_model(db))
            created=store.now()
            bos.import_demo_snapshot(db,owner,1,rows,created)
            db.execute('INSERT INTO unified_versions VALUES(?,?,?,?)',(owner,1,'[]',created))
            return {'version':1,'rows':bos.read_demo_snapshot(db,owner,1),'created':created,'source':'synthetic_teaching'}
        return {'version':row['version'],'rows':bos.read_demo_snapshot(db,owner,row['version']),'created':row['created'],'source':'synthetic_teaching'}

def available(run,actions=None):
    completed=set(run['completed'])
    if actions is None:actions=bos.actions()
    return [a for a in actions if a['id'] not in completed and set(a['needs'])<=completed]

def public(run,owner):
    out={k:v for k,v in run.items() if k!='snapshot_rows'}
    current=latest(owner)['version']
    return {**out,'initial_rows':run['snapshot_rows'],'available':available(run),'current_version':current,'stale':run['snapshot_version']!=current}

def load(owner,run_id):
    row=store.one('SELECT body FROM unified_runs WHERE id=? AND owner=?',(run_id,owner))
    if not row: raise HTTPException(404,'任务不存在或无权访问')
    return json.loads(row['body'])

def choose_next(run,actions=None):
    """One-step legal-candidate ranking by downstream unlocks; no model or real dispatch."""
    completed=set(run['completed'])
    if actions is None:actions=bos.actions()
    candidates=available(run,actions)
    if not candidates: raise ValueError('暂无可执行的步骤')
    def score(a):
        next_done=completed|{a['id']}
        unlock=sum(set(other['needs'])<=next_done and not set(other['needs'])<=completed for other in actions if other['id'] not in next_done)
        return (-unlock,-len(a['provides']),[x['id'] for x in actions].index(a['id']))
    return sorted(candidates,key=score)[0]['id']

def artifact_path(run,kind):
    folder=settings.runtime/'unified-artifacts'/run['id']
    folder.mkdir(parents=True,exist_ok=True)
    return folder/('chart.png' if kind=='chart' else 'report.pdf')

def plot(run):
    rows=run['metrics']; width=1000; height=max(360,125+len(rows)*48)
    im=Image.new('RGB',(width,height),'#f5f7fc'); d=ImageDraw.Draw(im)
    font_paths = [
        '/System/Library/Fonts/Hiragino Sans GB.ttc',
        'msyh.ttc', 'simhei.ttf', 'NotoSansCJK-Regular.ttc',
    ]
    def font(size):
        for path in font_paths:
            try:
                return ImageFont.truetype(path,size)
            except OSError:
                continue
        return ImageFont.load_default(size=size)
    d.text((28,18),'Line active-power ratio / 线路比值 (%)',font=font(25),fill='#18273d')
    d.text((30,53),f'DEMO  |  snapshot v{run["snapshot_version"]}  |  abs(P) / limit',font=font(17),fill='#5b6b80')
    left,right=145,900; high=max(125,max(x['loading_percent'] for x in rows)*1.12)
    pos=lambda v:left+(right-left)*v/high
    for i,row in enumerate(rows):
        y=92+i*48; val=row['loading_percent']; colour='#d76365' if row['over_limit'] else '#527cd2'
        d.text((30,y+3),row['line_id'],font=font(18),fill='#25364e')
        d.rounded_rectangle((left,y,pos(val),y+25),radius=5,fill=colour)
        d.text((min(pos(val)+8,920),y+3),f'{val:.2f}%',font=font(15),fill='#25364e')
    x=pos(100);d.line((x,84,x,height-40),fill='#aa5d25',width=2)
    d.text((x-28,height-32),'100%',font=font(16),fill='#aa5d25')
    im.save(artifact_path(run,'chart'))

def export_pdf(run):
    doc=fitz.open(); p=doc.new_page(width=595,height=842)
    def line(text,y,size=12,color=(0.2,0.25,0.32)):
        p.insert_text((38,y),text,fontname='china-s',fontsize=size,color=color)
    line('序流 · 线路有功限值比值分析',58,22,(0.16,0.24,0.46))
    line(f'演示快照 v{run["snapshot_version"]}   |   任务 {run["id"]}',83,10)
    line('演示数据，非实际BOS量测或调度。比值 = |P| / 给定限值 × 100%。',104,11)
    line(f'共 {len(run["metrics"])} 条线路，超过给定限值 {sum(x["over_limit"] for x in run["metrics"])} 条。',131,14)
    p.insert_image(fitz.Rect(35,145,560,440),filename=str(artifact_path(run,'chart')),keep_proportion=True)
    y=465
    line('线路       有功(MW)       给定限值(MW)       比值(%)',y,11)
    for row in run['metrics'][:15]:
        y+=18;line(f"{row['line_id']:<8}   {row['active_power_mw']:>9.2f}       {row['limit_mw']:>9.2f}       {row['loading_percent']:>8.2f}",y,10)
    if len(run['metrics'])>15:
        y+=18;line('其余明细见任务结构化结果。',y,10)
    line('数据来源：独立演示数据库。字段映射与单位范围尚未完成生产复核。',790,10)
    doc.save(artifact_path(run,'pdf'));doc.close()

def execute(run,action,model,actions):
    output={}; fields=[]
    field_map={f['key']:f for f in model['fields']}; by_id={a['id']:a for a in actions}
    if action in ('read_power','read_limit'):
        key='active_power_mw' if action=='read_power' else 'limit_mw'
        values=[{'line_id':r['line_id'],'value':r[key]} for r in run['snapshot_rows']]
        run['observations'][key]=values
        fields=[{'field_id':field_map[key]['id'],'key':key,'unit':field_map[key]['unit'],'values':values}]
        output={'count':len(values),'snapshot_version':run['snapshot_version']}
    elif action=='calculate':
        powers={r['line_id']:r['value'] for r in run['observations']['active_power_mw']}
        limits={r['line_id']:r['value'] for r in run['observations']['limit_mw']}
        if powers.keys()!=limits.keys(): raise ValueError('线路键不一致')
        run['metrics']=[{'line_id':k,'active_power_mw':p,'limit_mw':limits[k],'loading_percent':round(abs(p)/limits[k]*100,2),'over_limit':abs(p)>limits[k]} for k,p in powers.items()]
        output={'rows':run['metrics'],'over_limit_count':sum(r['over_limit'] for r in run['metrics']),'indicator_id':model['indicator']['id'],'indicator_key':model['indicator']['key']}
    elif action=='chart':
        plot(run);output={'kind':'chart','url':f"/api/unified/runs/{run['id']}/artifact/chart"}
    elif action=='pdf':
        export_pdf(run);output={'kind':'pdf','url':f"/api/unified/runs/{run['id']}/artifact/pdf"}
    run['completed'].append(action)
    run['events'].append({'seq':len(run['events'])+1,'operation':action,'label':by_id[action]['label'],'observed_fields':fields,'output':output,'time':store.now()})
    run['status']='complete' if len(run['completed'])==len(actions) else 'running'
    return run

class Strict(BaseModel):
    model_config=ConfigDict(extra='forbid',allow_inf_nan=False)
class Row(Strict):
    line_id:str
    active_power_mw:float=Field(ge=-1000,le=1000)
    limit_mw:float=Field(ge=1,le=1000)
class Update(Strict):
    expected_version:int
    rows:list[Row]=Field(min_length=1,max_length=50)
class Create(Strict):
    session_id:str=Field(default='',max_length=100)
    prompt:str=Field(min_length=1,max_length=1000)
    strategy:Literal['manual','special']='special'
class Step(Strict):
    expected_revision:int
    action:str|None=None

class ProjectGroup(Strict):
    id:str=Field(min_length=1,max_length=64)
    name:str=Field(min_length=1,max_length=60)
    record_keys:list[str]=Field(default_factory=list,max_length=500)
class ProjectLayout(Strict):
    revision:int=Field(ge=0)
    groups:list[ProjectGroup]=Field(max_length=30)

def build_router(actor):
    router=APIRouter(prefix='/api/unified')
    @router.get('/project-layout')
    def read_projects(user=Depends(actor)):
        r=store.one('SELECT revision,groups FROM unified_project_layout WHERE owner=?',(user['id'],))
        return {'revision':r['revision'],'groups':json.loads(r['groups'])} if r else {'revision':0,'groups':[]}
    @router.post('/project-layout')
    def save_projects(body:ProjectLayout,user=Depends(actor)):
        owner=user['id']
        groups=[g.model_dump() for g in body.groups]
        if len({g['id'] for g in groups})!=len(groups) or any(not g['name'].strip() for g in groups):raise HTTPException(422,'项目标识或名称无效')
        keys=[k for g in groups for k in g['record_keys']]
        if len(set(keys))!=len(keys):raise HTTPException(422,'同一记录只能属于一个项目')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT revision FROM unified_project_layout WHERE owner=?',(owner,)).fetchone()
            revision=row['revision'] if row else 0
            if revision!=body.revision:raise HTTPException(409,'项目记录已更新，请刷新记录库')
            for key in keys:
                kind,sep,rid=key.partition(':')
                table={'task':'tasks','upstream':'upstream_turns','run':'unified_runs'}.get(kind)
                if not sep or not table or not db.execute(f'SELECT 1 FROM {table} WHERE id=? AND owner=?',(rid,owner)).fetchone():raise HTTPException(422,'记录不存在或不属于当前账号')
            db.execute('INSERT INTO unified_project_layout VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision,groups=excluded.groups',(owner,revision+1,store.dumps(groups)))
        return {'revision':revision+1,'groups':groups}
    @router.get('/model')
    def model(user=Depends(actor)): return bos.teaching_model()
    @router.get('/data')
    def data(user=Depends(actor)): return latest(user['id'])
    @router.post('/data')
    def update(body:Update,user=Depends(actor)):
        owner=user['id'];latest(owner)
        try: rows=clean_rows([r.model_dump() for r in body.rows])
        except ValueError as exc: raise HTTPException(422,str(exc)) from exc
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            v=db.execute('SELECT MAX(version) FROM unified_versions WHERE owner=?',(owner,)).fetchone()[0]
            if v!=body.expected_version: raise HTTPException(409,'版本已更新，请刷新')
            created=store.now()
            bos.import_demo_snapshot(db,owner,v+1,rows,created)
            db.execute('INSERT INTO unified_versions VALUES(?,?,?,?)',(owner,v+1,'[]',created))
        return latest(owner)
    @router.get('/artifacts')
    def archives(user=Depends(actor)):
        records=[]
        for row in store.many('SELECT body FROM unified_runs WHERE owner=? ORDER BY rowid DESC',(user['id'],)):
            run=json.loads(row['body'])
            artifacts=[{'label':label,'url':f"/api/unified/runs/{run['id']}/artifact/{kind}"} for kind,label in [('chart','线路图表 PNG'),('pdf','线路报告 PDF')] if kind in run['completed']]
            if artifacts:
                records.append({'id':run['id'],'session':run.get('session_id',run['id']),'prompt':run['prompt'],'created':run['created'],'artifacts':artifacts})
        return records

    @router.get('/runs')
    def runs(user=Depends(actor)):
        return [public(json.loads(r['body']),user['id']) for r in store.many('SELECT body FROM unified_runs WHERE owner=? ORDER BY rowid DESC LIMIT 30',(user['id'],))]
    @router.post('/runs')
    def create(body:Create,user=Depends(actor)):
        ensure_writable(user['id'],body.session_id)
        owner=user['id']; snap=latest(owner)
        # Explicit selected workflow, not arbitrary natural-language execution.
        run={'id':store.uid('join'),'prompt':body.prompt,'intent':'line_ratio_report','strategy':body.strategy,'status':'ready',
             'snapshot_version':snap['version'],'snapshot_rows':snap['rows'],'source':'synthetic_teaching',
             'completed':[],'observations':{},'metrics':[],'events':[],'created':store.now()}
        run['session_id']=body.session_id or run['id']
        store.execute('INSERT INTO unified_runs VALUES(?,?,?)',(run['id'],owner,store.dumps(run)))
        return public(run,owner)
    @router.get('/runs/{run_id}')
    def detail(run_id:str,user=Depends(actor)): return public(load(user['id'],run_id),user['id'])
    @router.post('/runs/{run_id}/step')
    def step(run_id:str,body:Step,user=Depends(actor)):
        owner=user['id']
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute('SELECT body FROM unified_runs WHERE owner=? AND id=?',(owner,run_id)).fetchone()
            if not row:raise HTTPException(404,'任务不存在或无权访问')
            run=json.loads(row['body'])
            if len(run['events'])!=body.expected_revision:raise HTTPException(409,'任务版本已更新，请刷新')
            if run['status']=='complete':raise HTTPException(409,'任务已完成')
            actions=bos.actions(db)
            model=bos.teaching_model(db)
            action=body.action
            if run['strategy']=='special':
                if action is not None:raise HTTPException(422,'特殊模式使用算法选择下一步')
                action=choose_next(run,actions)
            if action not in {a['id'] for a in available(run,actions)}:raise HTTPException(422,'候选动作前提尚未满足')
            try:
                execute(run,action,model,actions)
                if action=='calculate':bos.write_demo_indicators(db,owner,run)
            except (ValueError,OSError,RuntimeError) as exc:raise HTTPException(422,f'步骤未完成：{exc}') from exc
            db.execute('UPDATE unified_runs SET body=? WHERE id=? AND owner=?',(store.dumps(run),run_id,owner))
        return public(run,owner)
    @router.get('/runs/{run_id}/artifact/{kind}')
    def artifact(run_id:str,kind:Literal['chart','pdf'],user=Depends(actor)):
        run=load(user['id'],run_id)
        if kind not in run['completed']:raise HTTPException(404,'产物尚未生成')
        path=artifact_path(run,kind)
        if not path.is_file():raise HTTPException(404,'产物文件不可用')
        return FileResponse(path,media_type='image/png' if kind=='chart' else 'application/pdf',filename=path.name,content_disposition_type='inline')
    return router
