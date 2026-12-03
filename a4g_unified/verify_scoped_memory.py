"""Verify memory controls, ordinary chat and project boundaries against a disposable SQLite database."""
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch, AsyncMock

from fastapi.testclient import TestClient


def run(client):
    from app import llm, scoped_memory, storage, web_chat
    from app.config import settings
    from app.tools import web_search

    def request(method, path, body=None):
        result=client.request(method,'/api/'+path,json=body)
        result.raise_for_status()
        return result

    def login(user):
        request('POST','auth/login',{'username':user,'password':'Agent2026!'})

    def chat(session, question, **options):
        body={'mode':'demo','session_id':session,'question':question,**options}
        response=request('POST','chat/stream',body)
        frames=[(f[0][7:],json.loads(f[1][6:])) for frame in response.text.strip().split('\n\n') if (f:=frame.splitlines())]
        assert frames[-1][0]=='done', frames
        return ''.join(data['text'] for name,data in frames if name=='answer_delta')

    def personal():
        return request('GET','memory').json()

    assert client.get('/api/memory').status_code==401
    login('demo')
    owner=request('GET','auth/me').json()['id']
    assert personal()=={'enabled':True,'history_enabled':False,'items':[]}
    request('POST','unified/project-layout',{'revision':0,'groups':[{'id':'alpha','name':'样例甲'},{'id':'beta','name':'样例乙'}]})
    for sid,pid in [('a','alpha'),('b','alpha'),('c','beta'),('d',None),('e',None)]:
        request('POST','sessions',{'id':sid,'project_id':pid})
    assert '已记住' in chat('a','我喜欢先写结论，再用表格回答。')
    chat('a','本项目的断面阈值采用 73%，样例代号 SOLAR-Q73。')
    assert len(personal()['items'])==1
    chat('a','记住：本项目的线路目标是 61%。')
    assert len(personal()['items'])==1
    assert '已记住' in chat('a','记住：称呼我小序。')
    assert '已删除' in chat('b','忘记小序')
    ref=scoped_memory.recalled(owner,'b','本项目的断面阈值？')
    assert any('SOLAR-Q73' in s for s in ref[1])
    assert not any('小序' in s for s in [*ref[0],*ref[1]])
    assert not scoped_memory.recalled(owner,'c','本项目断面阈值')[1]
    assert not scoped_memory.recalled(owner,'d','断面阈值')[1]
    assert not any('SOLAR-Q73' in str(r) for r in personal()['items'])
    # The model receives approved context; search receives only public terms from the current turn.
    seen=[]
    async def live(messages,**kwargs):
        seen.append(messages)
        yield '需要核实。'+web_chat.MARKER+'["公开标准"]'
    search=AsyncMock(return_value={'provider':'测试','results':[]})
    with patch.object(settings,'api_key','synthetic-test-only'),patch.object(llm,'stream_completion',live),patch.object(web_search,'search_web',search):
        chat('b','本项目断面阈值；请核对公开标准',mode='live',web_enabled=True)
        assert 'SOLAR-Q73' in str(seen[-1]) and '先写结论' in str(seen[-1])
        search.assert_awaited_once_with('公开标准')
    # Moving the source out of the project immediately revokes future project recall.
    request('PATCH','sessions/a',{'project_id':None})
    assert not scoped_memory.recalled(owner,'b','SOLAR-Q73')[1]
    request('PATCH','sessions/a',{'project_id':'alpha'})
    assert any('SOLAR-Q73' in s for s in scoped_memory.recalled(owner,'b','SOLAR-Q73')[1])
    # Independent opt-in history: unassigned sessions can see related unassigned records.
    chat('d','地热报告编号为 GX-8841。')
    assert not scoped_memory.recalled(owner,'e','地热报告编号')[1]
    request('PATCH','memory/settings',{'history_enabled':True})
    assert personal()['enabled']
    assert any('GX-8841' in s for s in scoped_memory.recalled(owner,'e','地热报告编号')[1])
    assert not any('SOLAR-Q73' in s for s in scoped_memory.recalled(owner,'e','断面阈值')[1])
    assert not any('GX-8841' in s for s in scoped_memory.recalled(owner,'b','地热报告编号')[1])
    request('DELETE','sessions/d')
    assert not scoped_memory.recalled(owner,'e','地热报告编号')[1]
    # User-scoped CRUD including update/duplication and other-account access.
    note_id=request('POST','memory/items',{'text':'优先使用图表。'}).json()['items'][0]['id']
    edited=request('PATCH','memory/items/'+note_id,{'text':'优先使用分点。'}).json()
    assert edited['items'][0]['text']=='优先使用分点。'
    request('POST','memory/items',{'text':'优先使用分点。'})
    assert len(personal()['items'])==2
    assert client.post('/api/memory/items',json={'text':'密钥是 abc123'}).status_code==422
    login('reviewer')
    assert not personal()['items']
    assert client.patch('/api/memory/items/'+note_id,json={'text':'跨账号修改'}).status_code==404
    assert client.delete('/api/memory/items/'+note_id).status_code==404
    assert scoped_memory.recalled(request('GET','auth/me').json()['id'],'b','本项目断面阈值')==([],[])
    login('demo')
    request('DELETE','memory/items/'+note_id)
    request('PATCH','memory/settings',{'enabled':False})
    assert personal()['history_enabled']
    assert '已关闭' in chat('b','记住：我希望使用英文。')
    assert not scoped_memory.recalled(owner,'b','本项目断面阈值')[0]
    assert not scoped_memory.recalled(owner,'b','本项目断面阈值')[1]
    request('PATCH','memory/settings',{'enabled':True,'history_enabled':False})
    assert scoped_memory.recalled(owner,'b','本项目断面阈值')[0]
    request('DELETE','sessions/a')
    assert not scoped_memory.recalled(owner,'b','SOLAR-Q73')[1]
    # Ordinary chat can follow a document or work turn, without feeding full citations/tool payloads.
    prior={'answer':'当轮总结值 XH-321。','sources':[{'raw':'HIDDEN_RAW'}],'contract':{'intent_type':'knowledge_qa'}}
    storage.execute('INSERT INTO upstream_turns VALUES(?,?,?,?,?,?)',('previous',owner,'e','根据资料解释断面',storage.dumps(prior),storage.now()))
    from app.memory import select_context
    history,_=select_context(owner,'e','刚才的结论？')
    assert 'XH-321' in str(history) and 'HIDDEN_RAW' not in str(history)
    print('PASS: memory HTTP/SSE, auth, preferences, dynamic project membership, independent history opt-in, owner isolation, deletion, mixed-mode context and web privacy')


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-scoped-') as root:
        os.environ.update(AGENT_RUNTIME_DIR=root,PYTHON_DOTENV_DISABLED='1')
        from app.main import app
        with TestClient(app) as client:
            run(client)
