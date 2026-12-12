"""Owner-scoped conversation index over persisted chat, document and workflow records."""
import json
import re
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import storage as store
from .config import ROOT, settings


def init():
    with store.db() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS conversation_metadata(
                owner TEXT NOT NULL, session_id TEXT NOT NULL, title TEXT,
                project_id TEXT, project_set INTEGER NOT NULL DEFAULT 0,
                example INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
                created TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(owner,session_id));
            CREATE UNIQUE INDEX IF NOT EXISTS conversation_example_per_owner
                ON conversation_metadata(owner) WHERE example=1 AND deleted=0;
            CREATE TABLE IF NOT EXISTS conversation_work_handoffs(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, session_id TEXT NOT NULL,
                question TEXT NOT NULL, created TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS conversation_handoff_session ON conversation_work_handoffs(owner,session_id);
            CREATE TABLE IF NOT EXISTS conversation_example_turns(
                owner TEXT NOT NULL, session_id TEXT NOT NULL, position INTEGER NOT NULL,
                kind TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, created TEXT NOT NULL,
                PRIMARY KEY(owner,session_id,position));
            CREATE INDEX IF NOT EXISTS conversation_tasks ON tasks(owner,session_id);
            CREATE INDEX IF NOT EXISTS conversation_messages ON messages(owner,session_id);
            CREATE INDEX IF NOT EXISTS conversation_upstream ON upstream_turns(owner,session_id);
        """)

        # A tab or an asynchronous request can outlive a deletion. Keep such writes
        # from reintroducing private text even between API validation and INSERT.
        for table in ('tasks','messages','upstream_turns','unified_runs','local_demo_runs'):
            session = ("json_extract(NEW.body,'$.session_id')" if table.endswith('_runs') else 'NEW.session_id')
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS reject_deleted_{table} BEFORE INSERT ON {table}
                        WHEN EXISTS(SELECT 1 FROM conversation_metadata WHERE owner=NEW.owner
                                    AND session_id={session} AND deleted=1)
                        BEGIN SELECT RAISE(ABORT,'conversation_deleted'); END""")
        for table in ('unified_runs','local_demo_runs'):
            db.execute(f"CREATE INDEX IF NOT EXISTS conversation_{table} ON {table}(owner,{RUN_SESSION})")


def is_deleted(owner,sid):
    return bool(sid and store.one("SELECT 1 FROM conversation_metadata WHERE owner=? AND session_id=? AND deleted=1",
                                  (owner,sid)))


def ensure_writable(owner,sid):
    if is_deleted(owner,sid):
        raise HTTPException(409,'该对话已删除，请新建对话')


# Old project layouts grouped individual rows. Infer membership only if all of a
# conversation's assignable records agree. Explicit conversation moves take precedence.
TASK_KIND = "CASE WHEN json_extract(state,'$.task_type')='chat' THEN 'chat' ELSE 'work' END"
UPSTREAM_KIND = """CASE WHEN json_extract(response,'$.contract.schema_version') LIKE 'bos.%'
    OR json_extract(response,'$.contract.intent_type') IN ('data_query','analysis','plan_request') THEN 'work'
    WHEN json_extract(response,'$.contract.intent_type')='chat' THEN 'chat' ELSE 'retrieval' END"""
RUN_SESSION = "COALESCE(NULLIF(json_extract(body,'$.session_id'),''),id)"
RUN_CREATED = "json_extract(body,'$.created')"
RUN_UPDATED = f"COALESCE(json_extract(body,'$.updated'),json_extract(body,'$.events[#-1].time'),{RUN_CREATED})"


def _records(db, owner, sid=None):
    # Keep large file chunks, model outputs and snapshot content out of the sidebar index.
    def scope(key='session_id', owner_field='owner'):
        return f'{owner_field}=?' + (f' AND {key}=?' if sid is not None else '')

    queries = [
        f"SELECT session_id,NULL,substr(question,1,100),created,created,'work' FROM conversation_work_handoffs WHERE {scope()}",
        f"SELECT session_id, 'task:'||id, substr(prompt,1,100), created, updated, {TASK_KIND} FROM tasks WHERE {scope()}",
        f"SELECT session_id, 'upstream:'||id, substr(question,1,100), created, created, {UPSTREAM_KIND} FROM upstream_turns WHERE {scope()}",
        f"""SELECT {RUN_SESSION}, 'run:'||id, substr(json_extract(body,'$.prompt'),1,100),
                 {RUN_CREATED}, {RUN_UPDATED}, 'work' FROM unified_runs WHERE {scope(RUN_SESSION)}""",
        f"""SELECT {RUN_SESSION}, 'kes:'||id, coalesce(nullif(substr(json_extract(body,'$.goal_text'),1,100),''),'KES 指令规划'),
                 {RUN_CREATED}, {RUN_UPDATED}, 'work' FROM local_demo_runs WHERE {scope(RUN_SESSION)}""",
        f"""SELECT session_id, NULL, substr(question,1,100), created, created, kind
            FROM conversation_example_turns WHERE {scope()} ORDER BY position""",
        f"""SELECT m.session_id, NULL,
                  substr((SELECT first.content FROM messages first WHERE first.owner=m.owner AND first.session_id=m.session_id
                          AND first.role='user' ORDER BY first.created,first.rowid LIMIT 1),1,100),
                  min(m.created), max(m.created), 'chat'
            FROM messages m WHERE {scope('m.session_id','m.owner')} AND NOT EXISTS(
                  SELECT 1 FROM tasks t WHERE t.owner=m.owner AND t.session_id=m.session_id) GROUP BY m.session_id""",
    ]
    args = (owner,sid) if sid is not None else (owner,)
    for query in queries:
        yield from db.execute(query, args)


def _groups(db, owner):
    row = db.execute("SELECT groups FROM unified_project_layout WHERE owner=?", (owner,)).fetchone()
    return json.loads(row[0]) if row else []


def _index(db, owner, sid=None):
    groups = _groups(db, owner)
    projects = {g['id'] for g in groups}
    assignments = {key: g['id'] for g in groups for key in g.get('record_keys', [])}
    records = {}
    for record_sid, key, title, created, updated, kind in _records(db, owner, sid):
        if record_sid:
            records.setdefault(record_sid, []).append((created or '', updated or created or '', kind, title or '', key))
    query = "SELECT * FROM conversation_metadata WHERE owner=?"
    if sid is not None:
        query += " AND session_id=?"
    meta = {r['session_id']: r for r in db.execute(query,(owner,sid) if sid is not None else (owner,))}
    result = []
    for sid in records.keys() | meta.keys():
        row = meta.get(sid)
        if row and row['deleted']:
            continue
        items = sorted(records.get(sid, []), key=lambda r:(r[0], r[1], r[2], r[4] or ''))
        kinds = list(dict.fromkeys(r[2] for r in items))
        project_ids = {assignments.get(r[4]) for r in items if r[4]}
        project = project_ids.pop() if len(project_ids)==1 else None
        if row and row['project_set']:
            project = row['project_id'] if row['project_id'] in projects else None
        created = min(([items[0][0]] if items else []) + ([row['created']] if row else []))
        updated = max([r[1] for r in items] + ([row['updated']] if row else []))
        result.append({'id':sid, 'title': (row['title'] if row else None) or next(
            (r[3] for r in items if r[3]), '新对话'), 'created':created, 'updated':updated,
            'project_id':project, 'example':bool(row and row['example']), 'kinds':kinds,
            'latest_kind':items[-1][2] if items else None})
    return sorted(result, key=lambda r:(r['updated'],r['id']), reverse=True)


def list_sessions(owner):
    with store.db() as db:
        db.execute('BEGIN')
        return _index(db, owner)


def session_project(owner,session_id):
    with store.db() as db:
        db.execute('BEGIN')
        row = _find(db,owner,session_id)
        return row['project_id'] if row else None


def project_sessions(owner,project_id):
    return [s['id'] for s in list_sessions(owner) if s['project_id']==project_id and not s['example']]


def _turns(db, owner, sid):
    turns = []
    duplicates = Counter()
    args = (owner,sid)
    web_steps = defaultdict(list)
    for row in db.execute("""
        SELECT e.task_id, e.payload FROM tasks t JOIN events e ON e.task_id=t.id
        WHERE t.owner=? AND t.session_id=? AND e.type IN ('web_search','web_synthesis')
        ORDER BY e.seq
    """, args):
        step = json.loads(row['payload'])
        if 'query' not in step and step.get('title', '').startswith('正在搜索 · '):
            step['query'] = step['title'].removeprefix('正在搜索 · ')
        web_steps[row['task_id']].append(step)

    def add(uid, role, content, kind, created, **info):
        if content:
            turns.append({'id':uid,'role':role,'content':content,'kind':kind,'created':created,**info})

    for r in db.execute(f"SELECT *, {TASK_KIND} AS kind FROM tasks WHERE owner=? AND session_id=? ORDER BY created,rowid",args):
        info = {'task_id':r['id'],'status':r['status']}
        state=json.loads(r['state']); outputs=dict(state.get('generated_files') or {})
        if state.get('report_id') and not outputs:outputs[state['report_id']]='分析报告.md'
        receipts=dict(state.get('drive_receipts') or {})
        if outputs:
            marks=','.join('?' for _ in outputs)
            for saved in db.execute(f'SELECT file_id,receipt FROM harness_export_receipts WHERE owner=? AND file_id IN ({marks})',(owner,*outputs)):
                receipts[saved['file_id']]=json.loads(saved['receipt'])
        answer_info={**info,'artifacts':outputs,'drive_receipts':receipts}
        if state.get('task_type') == 'chat':
            answer_info['web_enabled'] = bool(state.get('web_enabled'))
        if r['id'] in web_steps:
            answer_info.update(steps=web_steps[r['id']], sources=state.get('web_sources', []))
        if (state.get('delivery') or {}).get('mode')=='retrieval':r=dict(r,kind='retrieval')
        add('user:'+r['id'],'user',r['prompt'],r['kind'],r['created'],**info)
        duplicates[('user',r['prompt'])] += 1
        if r['status'] in ('succeeded','waiting_input') and r['result']:
            add('answer:'+r['id'],'assistant',r['result'],r['kind'],r['updated'],**answer_info)
            duplicates[('assistant',r['result'])] += 1
        elif r['error']:
            add('status:'+r['id'],'assistant',r['error'],r['kind'],r['updated'],**answer_info)
    for r in db.execute("SELECT * FROM messages WHERE owner=? AND session_id=? ORDER BY created,rowid",args):
        key = (r['role'],r['content'])
        if duplicates[key]:
            duplicates[key] -= 1
        else:
            add(r['id'],r['role'],r['content'],'chat',r['created'])
    for r in db.execute(f"SELECT *, {UPSTREAM_KIND} AS kind FROM upstream_turns WHERE owner=? AND session_id=? ORDER BY created,rowid",args):
        body = json.loads(r['response'])
        add('user:'+r['id'],'user',r['question'],r['kind'],r['created'])
        add('answer:'+r['id'],'assistant',body.get('answer'),r['kind'],r['created'],
            sources=body.get('sources',[]),contract=body.get('contract',{}))
    for table, run_type in [('unified_runs','unified'),('local_demo_runs','kes')]:
        for r in db.execute(f"SELECT id,body,{RUN_UPDATED} AS updated FROM {table} WHERE owner=? AND {RUN_SESSION}=?",args):
            run = json.loads(r['body'])
            prompt = run.get('prompt') or run.get('goal_text') or 'KES 指令规划'
            revision = len(run.get('events',[]))
            detail = run.get('reason') or {'running':'正在执行','ready':'等待执行','complete':'已完成','cancelled':'已取消',
                'blocked':'等待补充条件'}.get(run['status'],run['status'])
            info = {'run_id':r['id'],'run_type':run_type,'status':run['status']}
            add('user:'+r['id'],'user',prompt,'work',run['created'],**info)
            add('answer:'+r['id'],'assistant',f'{detail} · {revision} 步','work',r['updated'],**info)
    for r in db.execute("SELECT * FROM conversation_example_turns WHERE owner=? AND session_id=? ORDER BY position",args):
        uid = f"{sid}:{r['position']}"
        info = {'example':True,'expected_kind':r['kind']}
        add('user:'+uid,'user',r['question'],r['kind'],r['created'],**info)
        add('answer:'+uid,'assistant',r['answer'],r['kind'],r['created'],**info)
    for r in db.execute("SELECT id,question,created FROM conversation_work_handoffs WHERE owner=? AND session_id=? ORDER BY created,rowid",args):
        add('user:'+r['id'],'user',r['question'],'work',r['created'])
        add('answer:'+r['id'],'assistant',HANDOFF_ANSWER,'work',r['created'])
    return sorted(turns,key=lambda t:t['created'])


def unified_turns(owner,session_id):
    with store.db() as db:
        db.execute('BEGIN')
        deleted = db.execute("SELECT deleted FROM conversation_metadata WHERE owner=? AND session_id=?",
                             (owner,session_id)).fetchone()
        return [] if deleted and deleted[0] else _turns(db,owner,session_id)


def _find(db, owner, sid):
    return next(iter(_index(db,owner,sid)),None)


def _require(db, owner, sid):
    session = _find(db,owner,sid)
    if not session:
        raise HTTPException(404,'对话不存在或无权访问')
    return session


def _project(db, owner, project):
    if project is not None and project not in {g['id'] for g in _groups(db,owner)}:
        raise HTTPException(422,'项目不存在或无权访问')


def _ensure(db,owner,sid):
    now = store.now()
    db.execute("""INSERT INTO conversation_metadata(owner,session_id,created,updated) VALUES(?,?,?,?)
                  ON CONFLICT(owner,session_id) DO NOTHING""", (owner,sid,now,now))


class Create(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str | None = Field(default=None,min_length=1,max_length=100,pattern=r'^[a-zA-Z0-9_-]+$')
    project_id: str | None = Field(default=None,max_length=100)


HANDOFF_ANSWER = '已进入指令规划，等待确认目标或选择业务数据。'

class WorkHandoff(BaseModel):
    question: str = Field(min_length=1,max_length=6000)


class Edit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    title: str | None = Field(default=None,max_length=120)
    project_id: str | None = Field(default=None,max_length=100)


def build_router(actor):
    router = APIRouter(prefix='/api/sessions')

    @router.get('')
    def index(user=Depends(actor)):
        return list_sessions(user['id'])

    @router.post('')
    def create(body:Create,user=Depends(actor)):
        owner, sid = user['id'],body.id or str(uuid4())
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _project(db,owner,body.project_id)
            existing = _find(db,owner,sid)
            if existing:
                return existing
            if db.execute("SELECT deleted FROM conversation_metadata WHERE owner=? AND session_id=?",(owner,sid)).fetchone():
                raise HTTPException(409,'该对话已删除，请新建对话')
            _ensure(db,owner,sid)
            if body.project_id:
                db.execute("UPDATE conversation_metadata SET project_id=?,project_set=1 WHERE owner=? AND session_id=?",
                           (body.project_id,owner,sid))
            return _require(db,owner,sid)

    @router.post('/{sid}/work-handoff')
    def handoff(sid:str,body:WorkHandoff,user=Depends(actor)):
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',sid) or not body.question.strip():
            raise HTTPException(422,'请输入有效的会话与工作目标')
        owner = user['id']
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row=db.execute("SELECT deleted FROM conversation_metadata WHERE owner=? AND session_id=?",(owner,sid)).fetchone()
            if row and row['deleted']:
                raise HTTPException(409,'该对话已删除，请新建对话')
            db.execute("INSERT INTO conversation_work_handoffs VALUES(?,?,?,?,?)",
                       (store.uid('handoff'),owner,sid,body.question.strip(),store.now()))
        return {'answer':HANDOFF_ANSWER}

    @router.post('/routing-example')
    def routing_example(user=Depends(actor)):
        owner = user['id']
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute("SELECT session_id FROM conversation_metadata WHERE owner=? AND example=1 AND deleted=0",(owner,)).fetchone()
            if row:
                return _require(db,owner,row[0])
            sample = json.loads((ROOT/'data/evaluation/conversation_routes.json').read_text(encoding='utf-8'))
            sid = store.uid('example')
            _ensure(db,owner,sid)
            db.execute("UPDATE conversation_metadata SET example=1,title=? WHERE owner=? AND session_id=?",
                       ('多轮路由测试 · 合成示例',owner,sid))
            start = datetime.fromisoformat(store.now())
            for i,turn in enumerate(sample):
                db.execute("INSERT INTO conversation_example_turns VALUES(?,?,?,?,?,?,?)",
                           (owner,sid,i,turn['kind'],turn['question'],turn['answer'],(start+timedelta(microseconds=i)).isoformat()))
            return _require(db,owner,sid)

    @router.get('/{sid}/turns')
    def history(sid:str,user=Depends(actor)):
        with store.db() as db:
            db.execute('BEGIN')
            return {'session':_require(db,user['id'],sid),'turns':_turns(db,user['id'],sid)}

    @router.patch('/{sid}')
    def edit(sid:str,body:Edit,user=Depends(actor)):
        owner = user['id']
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _require(db,owner,sid)
            _ensure(db,owner,sid)
            if 'title' in body.model_fields_set:
                title = (body.title or '').strip()
                if not title:
                    raise HTTPException(422,'请输入对话名称')
                db.execute("UPDATE conversation_metadata SET title=?,updated=? WHERE owner=? AND session_id=?",
                           (title,store.now(),owner,sid))
            if 'project_id' in body.model_fields_set:
                _project(db,owner,body.project_id)
                db.execute("UPDATE conversation_metadata SET project_id=?,project_set=1,updated=? WHERE owner=? AND session_id=?",
                           (body.project_id,store.now(),owner,sid))
            return _require(db,owner,sid)

    @router.delete('/{sid}')
    def delete(sid:str,user=Depends(actor)):
        owner = user['id']
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            _require(db,owner,sid)
            if db.execute("SELECT 1 FROM tasks WHERE owner=? AND session_id=? AND status IN ('pending','running')",
                          (owner,sid)).fetchone():
                raise HTTPException(409,'请先停止正在执行的任务，再删除对话')
            keys = {r[1] for r in _records(db,owner,sid) if r[1]}
            groups = _groups(db,owner)
            if any(keys.intersection(g.get('record_keys',[])) for g in groups):
                for group in groups:
                    group['record_keys'] = [k for k in group['record_keys'] if k not in keys]
                db.execute("UPDATE unified_project_layout SET groups=?,revision=revision+1 WHERE owner=?",(store.dumps(groups),owner))
            _ensure(db,owner,sid)
            db.execute("UPDATE conversation_metadata SET deleted=1,title=NULL,project_id=NULL,updated=? WHERE owner=? AND session_id=?",
                       (store.now(),owner,sid))
            # Checkpoints can contain rendered evidence and the original question.
            # The owner/session prefix is matched literally (identifiers may contain "_").
            checkpoints = settings.runtime/'upstream-checkpoints.sqlite3'
            if checkpoints.is_file():
                db.execute('ATTACH DATABASE ? AS graph_history',(str(checkpoints),))
                prefix = f'{owner}:{sid}:'
                for table in ('checkpoints','writes'):
                    if db.execute("SELECT 1 FROM graph_history.sqlite_schema WHERE type='table' AND name=?",(table,)).fetchone():
                        db.execute(f'DELETE FROM graph_history.{table} WHERE substr(thread_id,1,?)=?',(len(prefix),prefix))
            chat_tasks = "SELECT id FROM tasks WHERE owner=? AND session_id=? AND json_extract(state,'$.task_type')='chat'"
            db.execute(f"DELETE FROM events WHERE task_id IN ({chat_tasks})",(owner,sid))
            db.execute(f"DELETE FROM tasks WHERE id IN ({chat_tasks})",(owner,sid))
            for table in ('conversation_example_turns','conversation_work_handoffs','messages','upstream_turns'):
                db.execute(f"DELETE FROM {table} WHERE owner=? AND session_id=?",(owner,sid))
        return {'deleted':True}

    return router
