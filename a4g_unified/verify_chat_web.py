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
    check_followup_search(chat, client)
    print('PASS: ordinary & opt-in chat, streamed revisions, citation links, privacy boundary, fallback, cancellation and stored final answer')


def check_followup_search(chat, client):
    """Drive the same browser-facing endpoint for both turns; capture the actual search boundary."""
    from app import llm
    from app.config import settings
    from app.tools import web_search
    from verify_search_providers import feed, providers

    first = '好耶，巴菲特最近死了吗？'
    again = '我现在打开了联网模式，你再试试？'
    draft = '本轮没有实际取得任何联网检索结果，还可以发起公开检索。'
    terms_by_topic = {'巴菲特': ['巴菲特', '最近', '死了'], '红杉天文台': ['红杉天文台', '公告']}
    synthesis_inputs = []
    summary = 'NO_EVIDENCE'

    def terms_for(message):
        for topic, words in terms_by_topic.items():
            if topic in message:
                return [word for word in words if word in message]
        if '联网模式' in message:
            return ['联网模式']
        return []

    async def stream(messages, **kwargs):
        if 'NO_EVIDENCE' in messages[0]['content']:
            synthesis_inputs.append(messages[-1]['content'])
            yield summary
        elif '<A4G_WEB_QUERY>' in messages[0]['content'] and '不带标记' not in messages[-1]['content']:
            terms = terms_for(messages[-1]['content'])
            yield draft + '<A4G_WEB_QUERY>' + json.dumps(terms, ensure_ascii=False)
        else:
            yield draft

    async def extract(messages, **kwargs):
        terms = terms_for(messages[-1]['content'])
        return {'content': json.dumps({'terms': terms}, ensure_ascii=False)}, {}

    row = {'title': '教学网页', 'url': 'https://example.org/education',
           'published': '2026-12-08', 'publisher': '合成测试来源',
           'snippet': '教学场景专用模拟摘要，无法回答人物消息。'}
    search = AsyncMock(return_value={'provider': '测试索引', 'results': [row]})
    with patch.object(settings, 'api_key', 'fixture-only'), patch.object(llm, 'stream_completion', stream), \
            patch.object(llm, 'completion', extract), patch.object(web_search, 'search_web', search):
        chat(first, session_id='replay', web_enabled=False)
        search.assert_not_awaited()
        events = chat(again, session_id='replay', web_enabled=True)
        assert search.await_count == 1
        query = search.await_args.args[0]
        assert '巴菲特' in query and '联网模式' not in query, query
        assert synthesis_inputs and '巴菲特' in synthesis_inputs[-1]
        answer = next(data['text'] for name, data in events if name == 'answer_final')
        assert draft not in answer and 'NO_EVIDENCE' not in answer
        steps = [data for name, data in events if name == 'step' and data.get('stage') in ('web_search', 'web_synthesis')]
        assert any(data.get('query') == query for data in steps), steps
        assert any(data.get('status') == 'insufficient' for data in steps)
        sources = next(data['sources'] for name, data in events if name == 'source_final')
        assert sources == [row]
        assert not any(draft in data['text'] for name, data in events if name == 'answer_delta')
        history = client.get('/api/sessions/replay/turns')
        history.raise_for_status()
        saved = history.json()['turns'][-1]
        assert saved['content'] == answer and saved['sources'] == sources and saved['steps'] == steps

        # A fresh subject in the same conversation must replace the earlier lookup.
        summary = '教学公告发布了一条样例记录 [1]。'
        row['snippet'] = '红杉天文台教学公告发布了一条样例记录。'
        events = chat('请联网查红杉天文台最近发布的公告', session_id='replay', web_enabled=True)
        assert search.await_count == 2
        query = search.await_args.args[0]
        assert '红杉天文台' in query and '巴菲特' not in query, query
        assert any(row['url'] in data.get('text', '') for name, data in events if name == 'answer_final')

        # An explicit new search must also work without the assistant inventing a refusal.
        chat('红杉天文台最近有公告吗？请用不带标记的文字回答。', session_id='standalone', web_enabled=True)
        assert search.await_count == 3 and '红杉天文台' in search.await_args.args[0]

        # Network opt-out, blank sessions, sensitive prior turns must never
        # put unrelated history, private terms, or the words "network mode" on the wire.
        before = search.await_count
        chat(again, session_id='standalone', web_enabled=False)
        chat('不要联网，请总结红杉天文台公告', session_id='standalone', web_enabled=True)
        chat(again, session_id='blank-conversation', web_enabled=True)
        chat('红杉天文台的密码是 fixtureSecret99，请查一下', session_id='private', web_enabled=False)
        chat(again, session_id='private', web_enabled=True)
        assert search.await_count == before, search.await_args_list
    # Run one entire pipeline through the real provider parser and the same HTTP/SSE endpoint.
    # Only the public services' HTTP responses and model output are simulated.
    with patch.object(settings, 'api_key', 'fixture-only'), patch.object(llm, 'stream_completion', stream), \
            patch.object(llm, 'completion', extract), providers({
                'www.bing.com': lambda: httpx.Response(403),
                'news.google.com': lambda: feed(('红杉天文台教学公告', row['url'], row['snippet'])),
            }) as requests:
        chat('红杉天文台最近有公告吗？', session_id='provider-replay', web_enabled=False)
        events = chat(again, session_id='provider-replay', web_enabled=True)
        assert len(requests) == 2 and all('红杉天文台' in query for _, query in requests), requests
        receipt = next(data for name, data in events if name == 'step' and data.get('count') == 1)
        attempts = {item['provider']: item for item in receipt['attempts']}
        assert attempts['Bing 网页搜索']['reason'] == 'HTTP 403'
        assert attempts['Google 新闻']['status'] == 'ok'
        final = next(data['text'] for name, data in events if name == 'answer_final')
        assert row['url'] in final and draft not in final
    print('PASS: screenshot follow-up topic at search boundary, citation on a new topic, '
          'clean insufficient-evidence answer, opt-out, unrelated sessions and private history')


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-chat-web-') as home:
        os.environ.update(AGENT_RUNTIME_DIR=home,PYTHON_DOTENV_DISABLED='1')
        from app.main import app
        with TestClient(app) as client:
            run(client)
