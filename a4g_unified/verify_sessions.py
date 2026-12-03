"""Exercise the actual owner-protected routes against an isolated SQLite database."""
import json
import os
import sqlite3
from pathlib import Path
import sys
import tempfile

from fastapi.testclient import TestClient


def check(client):
    from app import storage as store
    from app.config import settings
    from app.sessions import project_sessions, session_project, unified_turns

    def login(name):
        client.post('/api/auth/login',json={'username':name,'password':'Agent2026!'}).raise_for_status()

    def post(path, **body):
        response = client.post('/api/'+path,json=body)
        response.raise_for_status()
        return response

    login('demo')
    # Entering the workbench without a selected dataset records a pending goal, without claiming execution.
    question = '新项目请生成报告'
    pending = post('sessions/no_dataset/work-handoff',question=question).json()['answer']
    turns = client.get('/api/sessions/no_dataset/turns').json()['turns']
    assert [(t['kind'],t['content']) for t in turns] == [('work',question),('work',pending)]
    assert client.delete('/api/sessions/no_dataset').status_code == 200
    assert client.post('/api/sessions/no_dataset/work-handoff',json={'question':question}).status_code == 409
    owner = store.one("SELECT id FROM users WHERE username='demo'")['id']
    assert client.get('/api/sessions').json()==[]
    layout = post('unified/project-layout',revision=0,groups=[{'id':'p','name':'项目甲'}]).json()
    s = post('sessions',id='isolated',project_id='p').json()
    assert s['project_id']=='p' and s['title']=='新对话' and s['latest_kind'] is None
    sid=s['id']
    uri=f'/api/sessions/{sid}'
    assert post('sessions',id=sid).json()==s
    assert client.post('/api/sessions',json={'project_id':'missing'}).status_code==422
    question = '什么是有功功率？'
    post('chat/stream',session_id=sid,mode='demo',question=question)
    assert client.get('/api/sessions').json()[0]['title']==question
    post('upstream/stream',session_id=sid,mode='demo',evidence_only=True,question='根据资料给出复核编号。')
    run=post('unified/runs',session_id=sid,prompt='为线路生成图表和报告').json()
    kes=post('unified/local-demo/start',session_id=sid,planner='kes',goal_text='将平均限值比提高到 60%').json()
    assert run['id'] and kes['id']
    post('chat/stream',session_id=sid,mode='demo',question=question)
    result=client.get(uri+'/turns').json()
    assert result['session']['kinds']==['chat','retrieval','work'] and result['session']['latest_kind']=='chat'
    turns=result['turns']
    assert len(turns)==10 and len({t['id'] for t in turns})==10
    assert [t['kind'] for t in turns if t['role']=='user']==['chat','retrieval','work','work','chat']
    assert len([t for t in turns if t.get('run_id')==kes['id'] and t['run_type']=='kes'])==2
    assert len([t for t in turns if t.get('run_id')==run['id'] and t['run_type']=='unified'])==2
    assert next(t for t in turns if t['role']=='assistant' and t['kind']=='retrieval')['contract']['intent_type']=='document_qa'
    assert project_sessions(owner,'p')==[sid] and session_project(owner,sid)=='p'
    assert client.patch(uri,json={'title':'改名后的会话','project_id':None}).json()['project_id'] is None
    assert session_project(owner,sid) is None
    assert client.patch(uri,json={'project_id':'p'}).json()['title']=='改名后的会话'
    assert client.patch(uri,json={'title':'   '}).status_code==422
    seeded=post('sessions/routing-example').json()
    assert seeded['example'] and post('sessions/routing-example').json()['id']==seeded['id']
    fixture=json.loads((Path(__file__).parent/'data/evaluation/conversation_routes.json').read_text())
    examples=client.get('/api/sessions/'+seeded['id']+'/turns').json()['turns']
    assert [(t['content'],t['expected_kind']) for t in examples if t['role']=='user']==[(q['question'],q['kind']) for q in fixture]
    assert all(t['example'] for t in examples)

    login('reviewer')
    assert client.get('/api/sessions').json()==[]
    assert client.get(uri+'/turns').status_code==404 and client.delete(uri).status_code==404
    assert client.patch(uri,json={'title':'other'}).status_code==404
    assert client.post('/api/sessions',json={'project_id':'p'}).status_code==422
    assert post('sessions/routing-example').json()['id']!=seeded['id']
    # Session IDs are namespaced; two accounts can use the same caller-generated identifier.
    post('sessions',id=sid)
    assert client.get(uri+'/turns').json()['turns']==[]

    login('demo')
    post('chat/stream',session_id='old_session',mode='demo',question='旧会话')
    old=client.get('/api/sessions/old_session/turns').json()['turns'][0]['task_id']
    upstream=store.one("SELECT id FROM upstream_turns WHERE owner=? AND session_id=?",(owner,sid))['id']
    post('unified/project-layout',revision=layout['revision'],groups=[{'id':'p','name':'项目甲','record_keys':['task:'+old,'upstream:'+upstream]}])
    assert session_project(owner,'old_session')=='p'
    private_tasks=[t['task_id'] for t in turns if t.get('task_id') and t['role']=='user']
    assert private_tasks and store.list_events(private_tasks[0])
    checkpoint_db=settings.runtime/'upstream-checkpoints.sqlite3'
    prefix=f'{owner}:{sid}:'
    with sqlite3.connect(checkpoint_db) as graph:
        assert graph.execute('SELECT count(*) FROM checkpoints WHERE substr(thread_id,1,?)=?',(len(prefix),prefix)).fetchone()[0]>0
    assert client.delete(uri).json()=={'deleted':True}
    with sqlite3.connect(checkpoint_db) as graph:
        for table in ('writes','checkpoints'):
            assert not graph.execute(f'SELECT count(*) FROM {table} WHERE substr(thread_id,1,?)=?',(len(prefix),prefix)).fetchone()[0]
    for task in private_tasks:
        assert client.get('/api/tasks/'+task).status_code==404 and not store.list_events(task)
    assert client.post('/api/chat/stream',json={'question':'旧页面问题','mode':'demo','session_id':sid}).status_code==409
    assert client.post('/api/upstream/stream',json={'question':'旧页面资料','mode':'demo','session_id':sid}).status_code==409
    assert client.post('/api/unified/runs',json={'prompt':'旧页面工作','session_id':sid}).status_code==409
    try:
        store.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)',('obsolete',owner,sid,'user','迟到的请求',store.now()))
    except sqlite3.IntegrityError as exc:
        assert 'conversation_deleted' in str(exc)
    else:
        raise AssertionError('late write escaped deletion')

    assert not unified_turns(owner,sid) and client.get(uri+'/turns').status_code==404
    assert sid not in [x['id'] for x in client.get('/api/sessions').json()]
    assert client.post('/api/sessions',json={'id':sid}).status_code==409
    assert client.get('/api/unified/runs/'+run['id']).status_code==200
    new_layout=client.get('/api/unified/project-layout').json()
    assert new_layout['groups'][0]['record_keys']==['task:'+old]
    assert client.get('/api/sessions/old_session/turns').json()['session']['project_id']=='p'
    assert client.delete('/api/sessions/'+seeded['id']).status_code==200
    assert post('sessions/routing-example').json()['id']!=seeded['id']
    print('PASS conversation aggregation, task deduplication, KES, seeded route fixture, project membership, owner isolation and deletion')


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-sessions-') as tmp:
        os.environ.update(AGENT_RUNTIME_DIR=tmp,AGENT_EMBEDDING_BACKEND='character',AGENT_VECTOR_BACKEND='memory',
                          AGENT_OBJECT_BACKEND='local',PYTHON_DOTENV_DISABLED='1')
        from app.main import app
        with TestClient(app) as client:
            check(client)
