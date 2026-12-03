"""Run the chat HTTP/SSE contract on an isolated database; model and public search are doubles."""
import asyncio
from collections import deque
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import httpx


def run(client):
    from app import llm, storage, streaming, web_chat
    from app.config import settings
    from app.tools import web_search

    replies = deque()
    async def model(messages, **kwargs):
        assert replies, 'unexpected model call'
        for part in replies.popleft():
            yield part

    def chat(q, **rest):
        r=client.post('/api/chat/stream',json={'question':q,'mode':'live',**rest})
        r.raise_for_status()
        frames = [(parts[0][7:], json.loads(parts[1][6:]))
                  for frame in r.text.strip().split('\n\n') if (parts:=frame.splitlines())]
        assert frames[-1][0]=='done', frames
        detail=client.get('/api/tasks/'+frames[-1][1]['task_id']).json()
        assert detail['status']=='succeeded' and frames[0][0]=='session'
        ordered=[data['text'] for name,data in frames if name=='answer_final']
        if ordered:
            assert detail['result']==ordered[-1]
            msgs=client.get('/api/conversations/'+frames[0][1]['session_id']).json()
            assert msgs[-1]['content']==ordered[-1]
        return frames

    search=AsyncMock()
    classify=AsyncMock(side_effect=AssertionError('unexpected decision model call'))
    with patch.object(settings,'api_key','synthetic-test-only'), patch.object(llm,'stream_completion',model), patch.object(llm,'completion',classify), patch.object(web_search,'search_web',search):
        assert client.post('/api/chat/stream',json={'question':'ping','web_enabled':True}).status_code==401
        client.post('/api/auth/login',json={'username':'demo','password':'Agent2026!'}).raise_for_status()
        replies.append(['普通回答'])
        chat('查最新资料',session_id='old')
        search.assert_not_awaited()
        replies.append(['能量守恒','是基本定律。'])
        events=chat('什么是能量守恒',web_enabled=True)
        assert events[-2][1]['text']=='能量守恒是基本定律。'
        search.assert_not_awaited()
        search.return_value={'provider':'测试索引','results':[{'title':'资料（甲）','url':'https://example.org/r(2)','snippet':'本次测试的合成观测值为42。'}]}
        replies.extend([['已知口径。\n<A4','G_WEB_QUERY>', '["抽水蓄能","装机容量"]'],
                        ['截至样例日，','合成值42 [1]。']])
        events=chat('抽水蓄能装机容量怎么样？',web_enabled=True,session_id='old')
        search.assert_awaited_once_with('抽水蓄能 装机容量')
        assert 'A4G_WEB_QUERY' not in str(events)
        assert [d['stage'] for n,d in events if n=='step'][-1]=='web_synthesis'
        assert any('核查后的回答' in d['text'] for n,d in events if n=='answer_delta')
        text=events[-2][1]['text']
        assert '**[1]**' in text and '[1. 资料（甲）](https://example.org/r%282%29)' in text
        assert '已知口径' not in text
        replies.append(['需要核查。<A4G_WEB_QUERY>["历史中的私密资料"]'])
        chat('请问最新情况',web_enabled=True,session_id='old')
        assert search.await_count==1
        replies.append(['还需核查。<A4G_WEB_QUERY>["公开话题"]'])
        search.side_effect=httpx.ConnectError('private diagnostic')
        events=chat('公开话题，查最新资料',web_enabled=True)
        assert '本次联网核查未完成' in events[-2][1]['text'] and 'private diagnostic' not in str(events)
        search.side_effect=ImportError("Using SOCKS proxy, but the 'socksio' package is not installed.")
        replies.append(['尚待核实。<A4G_WEB_QUERY>["公开话题"]'])
        events=chat('公开话题，查最新资料',web_enabled=True)
        assert '本次联网核查未完成' in events[-2][1]['text'] and 'socksio' not in str(events)
        search.side_effect=None
        search.return_value={'provider':'测试索引','results':[]}
        replies.append(['我需要核实。'])
        with patch.object(llm,'completion',AsyncMock(return_value=({'content':'{"terms":["公开话题"]}'},{}))):
            events=chat('公开话题最近有变化吗？',web_enabled=True)
            assert '没有可用的网页摘要' in events[-2][1]['text']
        assert not web_chat.safe_query('密码 abc123',['密码','abc123'])
        assert not web_chat.safe_query('密码是 abc123',['abc123'])
        assert not web_chat.safe_query('联系 13812345678',['13812345678'])
        assert not web_chat.safe_query('继续',['企业内部业务'])
        async def stop():
            owner=client.get('/api/auth/me').json()['id']
            replies.append(['正在回复','不会到达'])
            events=streaming.chat_events(streaming.ChatInput(question='公开话题',web_enabled=True),owner)
            async for e in events:
                if e['event']=='session':session=e['data']
                if e['event']=='answer_delta':break
            await events.aclose()
            assert storage.one('SELECT status FROM tasks WHERE id=?',(session['task_id'],))['status']=='cancelled'
            assert not storage.one("SELECT id FROM messages WHERE session_id=? AND role='assistant'",(session['session_id'],))
        asyncio.run(stop())
    print('PASS: ordinary & opt-in chat, streamed revisions, citation links, privacy boundary, fallback, cancellation and stored final answer')


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-chat-web-') as home:
        os.environ.update(AGENT_RUNTIME_DIR=home,PYTHON_DOTENV_DISABLED='1')
        from app.main import app
        with TestClient(app) as client:
            run(client)
