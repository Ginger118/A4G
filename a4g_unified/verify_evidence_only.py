"""Check material-only SSE, source numbering and stored history without network access."""
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

from fastapi.testclient import TestClient


def check(client):
    from app import llm, rag
    from app.config import settings
    client.post('/api/auth/login', json={'username':'demo','password':'Agent2026!'}).raise_for_status()
    client.post('/api/evaluation/demo/samples', json={}).raise_for_status()
    doc = next(d for d in client.get('/api/assets').json() if d['name']=='报告复核.md')
    question = '请规划如何查询报告复核编号，以及它的首次生效日期。'

    def run(selection, session):
        request = {'mode':'live','question':question,'document_ids':[doc['id']],
                   'evidence_only':True,'scene_ref':'already-selected','session_id':session}
        async def selector(messages, **options):
            assert options['reasoning_effort']=='off' and options['json_mode']
            table = json.loads(messages[-1]['content'])['passages']
            assert table and all(row['document']==doc['name'] for row in table)
            payload = selection(table)
            return {'content':json.dumps(payload,ensure_ascii=False)}, {}
        with patch.object(settings,'api_key','local-test'), patch.object(llm,'completion',selector), \
             patch.object(llm,'stream_completion',side_effect=AssertionError('unexpected ungrounded stream')):
            raw=client.post('/api/upstream/stream',json=request)
            raw.raise_for_status()
        events=[(part.splitlines()[0].removeprefix('event: '),
                 json.loads(part.splitlines()[1].removeprefix('data: ')))
                for part in raw.text.strip().split('\n\n')]
        saved=next(t['response'] for t in client.get('/api/upstream/sessions').json() if t['session_id']==session)
        assert events[-1][0]=='done' and saved['contract']['intent_type']=='document_qa'
        assert '未验证的常识' not in raw.text and '未验证的常识' not in str(saved)
        return events,saved

    events, saved=run(lambda rows: {'coverage':'partial','sentences':[
        next(r['id'] for r in rows if 'HX-021' in r['text'])
    ]},'test_partial')
    assert 'HX-021' in saved['answer'] and '**[1]**' in saved['answer'] and '无法据此确认' in saved['answer']
    assert [e for e,_ in events].count('source') == 1
    assert next(d for e,d in events if e=='answer_final')['text']==saved['answer']
    assert saved['sources'][0]['document_id']==doc['id']
    for label,payload in [('unsupported',{'coverage':'none','sentences':[]}),
                          ('out-of-range',{'coverage':'complete','sentences':[9999]}),
                          ('extra-output',{'coverage':'complete','sentences':[0],'answer':'未验证的常识'})]:
        events,saved=run(lambda rows:payload,'test_'+label)
        assert saved['contract']['status']=='needs_evidence' and not saved['sources']
        assert all(e!='source' for e,d in events)
    # Exercise the SDK exception observed on the live service, with a high-effort
    # user request. The internal selector disables reasoning only on that call.
    import asyncio
    import openai
    from unittest.mock import AsyncMock
    from openai.types.chat import ChatCompletion
    async def check_adapter():
        token=llm.request_effort.set('high')
        try:
            response=ChatCompletion(id='test',choices=[],created=0,model='test',object='chat.completion')
            with patch.object(settings,'api_key','local-test'), patch('langchain_deepseek.ChatDeepSeek') as make:
                make.return_value.bind.return_value.ainvoke=AsyncMock(side_effect=openai.LengthFinishReasonError(completion=response))
                try:
                    await llm.completion([],json_mode=True,reasoning_effort='off')
                except llm.ModelOutputTruncated:
                    pass
                else:
                    raise AssertionError('SDK truncation lost')
                assert make.call_args.kwargs['extra_body']=={'thinking':{'type':'disabled'}}
                assert llm.thinking_options()['reasoning_effort']=='high'
        finally:
            llm.request_effort.reset(token)
    asyncio.run(check_adapter())
    def exhausted(_):
        raise llm.ModelOutputTruncated('length')
    events,saved=run(exhausted,'test_exhausted')
    assert '按关键词匹配的原文' in saved['answer'] and saved['sources']
    assert all(s['document_id']==doc['id'] for s in saved['sources'])
    assert next(d for e,d in events if e=='answer_final')['text']==saved['answer']
    with patch.object(rag,'search',return_value=[]):
        events,saved=run(lambda _: (_ for _ in ()).throw(AssertionError('empty evidence called model')),'test_empty')
        assert saved['contract']['status']=='needs_evidence' and not saved['sources']
    print('PASS  selected document scope, partial evidence, refusal, invalid selector, empty retrieval, SSE/history equality')


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-evidence-') as tmp:
        os.environ.update(AGENT_RUNTIME_DIR=tmp,AGENT_EMBEDDING_BACKEND='character',
                          AGENT_VECTOR_BACKEND='memory',AGENT_OBJECT_BACKEND='local',PYTHON_DOTENV_DISABLED='1')
        os.environ.pop('AGENT_RERANK_MODEL_DIR',None)
        from app.main import app
        with TestClient(app) as client:
            check(client)
