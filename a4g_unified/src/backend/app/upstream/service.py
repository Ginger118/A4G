"""DAY11 SSE stages + DAY9.5 SQLite checkpoints, isolated by authenticated owner."""
from contextlib import asynccontextmanager
import json
import re
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from .graph import build_upstream_graph
from .. import storage as store
from ..config import settings
from ..sessions import ensure_writable, is_deleted

@asynccontextmanager
async def checkpoint_session(owner, session_id, thread_id):
    async with AsyncSqliteSaver.from_conn_string(str(settings.runtime/'upstream-checkpoints.sqlite3')) as saver:
        ensure_writable(owner,session_id)
        try:
            yield saver
        finally:
            if is_deleted(owner,session_id):
                await saver.adelete_thread(thread_id)


async def upstream_events(body,owner):
    session_id=body.session_id or store.uid('upstream')
    request_id=store.uid('request')
    thread_id=owner+':'+session_id+':'+request_id
    settings.runtime.mkdir(parents=True,exist_ok=True)
    yield {'event':'session','data':{'session_id':session_id,'request_id':request_id,'mode':body.mode}}
    async with checkpoint_session(owner,session_id,thread_id) as saver:
        graph=build_upstream_graph(saver)
        config={'configurable':{'thread_id':thread_id},'recursion_limit':16}
        last=store.one('SELECT question,response FROM upstream_turns WHERE owner=? AND session_id=? ORDER BY created DESC,rowid DESC LIMIT 1',(owner,session_id))
        previous=json.loads(last['response'])['contract'] if last else {}
        # Explicit current scope replaces old scope, preventing stale snapshot reuse.
        state={**body.model_dump(),'owner':owner,'request_id':request_id,'session_id':session_id,'previous':{'goal':previous.get('goal',{}),'scope':previous.get('scope',{})},'intent':{},'scope':{},'missing_fields':[],'evidence':[],'plan_steps':[],'answer':'','contract':{}}
        if re.search(r'这份|该文档|上(?:一|次|面).*?(?:资料|文档)|刚才那份|它里面|其中',body.question):
            last_answer=json.loads(last['response']) if last else {}
            sources=last_answer.get('sources',[])
            candidates=list(dict.fromkeys(h['document_id'] for h in sources if h.get('document_id')))
            if not body.document_ids:
                if len(candidates)==1 and store.one("SELECT id FROM assets WHERE id=? AND owner=? AND kind='knowledge'",(candidates[0],owner)):
                    state['document_ids']=candidates
                else:
                    state['previous']['reference_question']='请通过加号选择本轮所指的知识文档。'
            if last and state['document_ids'] and (not body.document_ids or set(body.document_ids).issubset(candidates)):
                state['previous']['retrieval_topic']=last['question'][:300]
        streamed=False
        async for part in graph.astream(state,config,stream_mode=['updates','custom'],version='v2'):
            if part['type']=='custom':
                streamed=True
                yield part['data']
                continue
            for node,values in part['data'].items():
                state.update(values)
                yield {'event':'step','data':{'stage':node,'status':'completed'}}
                # Document QA publishes only the sources selected for the final quotations.
                document_answer=state.get('evidence_only') or state.get('intent',{}).get('intent_type')=='document_qa'
                if node==('result_fusion' if document_answer else 'recall'):
                    for hit in state['evidence']:yield {'event':'source','data':hit}
        contract=state['contract']
        if contract['status']=='needs_clarification':yield {'event':'clarification','data':{'missing_fields':contract['missing_fields']}}
        if not streamed and state['answer']:
            yield {'event':'answer_delta','data':{'text':state['answer']}}
        from ..tools.citation_review import annotate, emphasize_citations
        state['evidence']=annotate(body.question,state['answer'],state['evidence'])
        raw_answer=state['answer']
        if state['evidence']:
            state['answer']=emphasize_citations(raw_answer,len(state['evidence']))
            if raw_answer!=state['answer']:
                yield {'event':'answer_final','data':{'text':state['answer']}}
            yield {'event':'source_final','data':{'sources':state['evidence']}}
        store.execute('INSERT INTO upstream_turns VALUES(?,?,?,?,?,?)',(request_id,owner,session_id,body.question,store.dumps({'answer':state['answer'],'original_answer':raw_answer,'contract':contract,'sources':state['evidence']}),store.now()))
        yield {'event':'plan','data':contract}
        yield {'event':'done','data':{'status':contract['status'],'session_id':session_id,'execution_authorized':False}}
