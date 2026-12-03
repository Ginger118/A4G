"""Exercise the normal authenticated endpoints with disposable accounts and a synthetic corpus."""
import base64
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
import httpx
import pymupdf
from fastapi.testclient import TestClient

def verify(client):
    from app import storage as store
    from app.config import settings
    from app.memory import select_context
    from app.tools import web_search
    from app.tools.citation_review import emphasize_citations
    def post(path,body):
        r=client.post('/api/'+path,json=body);r.raise_for_status();return r
    def login(name):
        post('auth/login',{'username':name,'password':'Agent2026!'})
    def ask(question, docs, session='qc'):
        response=post('upstream/stream',dict(question=question,document_ids=docs,session_id=session,mode='demo'))
        assert 'event: done' in response.text,response.text
        return client.get('/api/upstream/sessions').json()[0]
    assert client.get('/api/evaluation/answers').status_code==401
    login('demo')
    original=post('evaluation/demo/run?suite=portable',{}).json()
    assert original['summary']['scored_questions']==0
    post('evaluation/demo/samples',{})
    post('evaluation/demo/samples',{})
    docs=client.get('/api/assets').json()
    assert len(docs)==3
    report=post('evaluation/demo/run?suite=portable',{}).json()
    assert report['summary']['scored_questions']==4 and report['previous']['summary']['macro_recall'] is None
    from app import rag
    owner=client.get('/api/auth/me').json()['id']
    assert report['summary']['macro_precision'] > report['baseline']['macro_precision']
    assert report['summary']['macro_recall'] == 1
    assert not rag.search(owner,'草莓芝士蛋糕烘焙温度')
    assert all(len(case['hits']) <= 4 for case in report['cases'])
    assert client.get('/api/assets/'+docs[0]['id']+'/download').content
    print('检索实测',json.dumps(report['summary'],ensure_ascii=False))
    a=next(d for d in docs if '复核' in d['name'])
    first=ask('根据资料，报告复核编号是什么？',[a['id']])
    assert first['response']['sources'][0]['highlights'] and '**[1]**' in first['response']['answer']
    follow=ask('刚才那份文档的归档要求呢？',[])
    assert {h['document_id'] for h in follow['response']['sources']}=={a['id']}
    rows=client.get('/api/evaluation/answers').json();row=rows[0]
    path='evaluation/answers/'+row['id']+'/review'
    votes={'verdicts':['supported']*len(row['claims']),'note':'测试人工录入','cause':'无'}
    assert post(path,votes).json()['faithfulness']==1
    assert client.get('/api/evaluation/answers').json()[0]['review']['supported']==len(row['claims'])
    assert emphasize_citations('A [1] `[1]` [9] [1](url)',1)=='A **[1]** `[1]` [9] [1](url)'
    pdf=pymupdf.open();pdf.new_page().insert_text((20,40),'RAG synthetic PDF');raw=pdf.tobytes();pdf.close()
    def upload():
        return post('documents/pdf',{'name':'example.pdf','content_base64':base64.b64encode(raw).decode()}).json()
    pdf_id=upload()['id']
    md=client.get('/api/documents/'+pdf_id+'/markdown')
    assert '## 第 1 页' in md.text and 'RAG synthetic PDF' in md.text
    with tempfile.TemporaryDirectory() as tmp:
        stub=Path(tmp)/'mineru-test'
        stub.write_text('#!/bin/sh\nprintf "# Parsed fixture\\nHX-031" > "$4"\n');stub.chmod(0o700)
        with patch.dict(os.environ,AGENT_MINERU_KIT=str(stub)):
            parsed=upload()
            assert parsed['metadata']['extraction_method']=='mineru-markdown'
            assert client.get('/api/documents/'+parsed['id']+'/markdown').text.startswith('# Parsed fixture')
    true_client=httpx.AsyncClient
    def transport(req):
        assert req.url.params['q']=='电力系统'
        if req.url.host=='api.search.brave.com':
            assert req.headers['X-Subscription-Token']=='test-key'
            return httpx.Response(200,json={'web':{'results':[{'title':'文档','url':'https://example.org/doc','description':'<b>电力</b>系统'}]}})
        assert req.url.host=='www.bing.com' and req.url.params['format']=='rss'
        return httpx.Response(200,text='<rss><channel><item><title>文档</title><link>https://example.org/doc</link><description>&lt;b&gt;电力&lt;/b&gt;系统</description></item></channel></rss>')
    for key, provider in [('', 'Bing 网页搜索'), ('test-key', 'Brave Search')]:
        with patch.dict(os.environ,BRAVE_SEARCH_API_KEY=key),patch.object(web_search.httpx,'AsyncClient',side_effect=lambda **kw:true_client(transport=httpx.MockTransport(transport),**kw)):
            found=post('knowledge/web-search',{'query':'电力系统'}).json()
            assert found['provider']==provider and found['results'][0]['snippet']=='电力系统'
    def news_transport(req):
        english = req.url.host == 'www.bing.com'
        title = 'Irrelevant result' if english else '国家能源局电力统计公告'
        return httpx.Response(200,text=f'<rss><channel><item><title>{title}</title><link>https://example.org/story</link><description>{title}</description></item></channel></rss>')
    with patch.dict(os.environ,BRAVE_SEARCH_API_KEY=''),patch.object(web_search.httpx,'AsyncClient',side_effect=lambda **kw:true_client(transport=httpx.MockTransport(news_transport),**kw)):
        found=post('knowledge/web-search',{'query':'国家能源局 电力 统计'}).json()
        assert found['provider']=='Google 新闻' and found['results'][0]['title']=='国家能源局电力统计公告'
    login('reviewer')
    assert client.delete('/api/documents/'+a['id']).status_code==404
    assert client.post('/api/'+path,json=votes).status_code==404
    assert client.get('/api/documents/'+pdf_id+'/markdown').status_code==404
    login('demo')
    assert client.delete('/api/documents/'+a['id']).status_code==200
    assert client.get('/api/assets/'+a['id']).status_code==404
    assert client.get('/api/evaluation/demo?suite=portable').json()['stale']
    assert ask('刚才那份文档还有什么要求？',[])['response']['contract']['status']=='needs_clarification'
    owner=client.get('/api/auth/me').json()['id']
    for i in range(12):
        for role,value in [('user','目标 L02 至少60%' if i==0 else '过程说明'+str(i)),('assistant','简介'*80)]:
            store.execute('INSERT INTO messages VALUES(?,?,?,?,?,?)',(store.uid('msg'),owner,'m',role,value,store.now()))
    with patch.object(settings,'chat_context_budget',2500):
        memory,meta=select_context(owner,'m','继续')
    assert '目标 L02' in memory[0]['content'] and meta['estimated_input_units']<=2500
    print('PASS  引用二次标注 / 复核归因保存 / 单文档回指与缺失追问 / 移除与隔离 / 文本 PDF 转 MD')
    print('PASS  上下文压缩及预算 / 联网提供商模拟响应 / MinerU CLI 模拟契约')

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent/'src/backend'))
    with tempfile.TemporaryDirectory(prefix='a4g-rag-review-') as tmp:
        os.environ.update(AGENT_RUNTIME_DIR=tmp,AGENT_EMBEDDING_BACKEND='character',AGENT_VECTOR_BACKEND='memory',AGENT_OBJECT_BACKEND='local',PYTHON_DOTENV_DISABLED='1')
        os.environ.pop('AGENT_MINERU_KIT',None)
        from app.main import app
        with TestClient(app) as client:verify(client)
