import json
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from . import storage as store
from .tools.citation_review import claims

class Review(BaseModel):
    verdicts: list[Literal['supported','unsupported','unclear']] = Field(max_length=500)
    cause: Literal['无','缺少原文','检索排序','回答超出证据','引用错位']
    note: str = Field(default='',max_length=500)

def review_router(actor):
    router=APIRouter()
    @router.get('/api/evaluation/answers')
    def answers(user=Depends(actor)):
        rows=store.many("""SELECT id,question,response,created FROM upstream_turns WHERE owner=?
            AND json_array_length(response,'$.sources')>0 AND json_extract(response,'$.contract.status')='answered'
            ORDER BY created DESC,rowid DESC LIMIT 30""",(user['id'],))
        for row in rows:
            result=json.loads(row.pop('response'))
            row.update(claims=claims(result.get('original_answer',result['answer'])),sources=result['sources'],review=result.get('review'))
        return rows
    @router.post('/api/evaluation/answers/{turn}/review')
    def review(turn:str,body:Review,user=Depends(actor)):
        row=store.one('SELECT response FROM upstream_turns WHERE owner=? AND id=?',(user['id'],turn))
        if not row:raise HTTPException(404,'回答不存在')
        result=json.loads(row['response'])
        if not result.get('sources') or result['contract']['status']!='answered' or len(claims(result.get('original_answer',result['answer'])))!=len(body.verdicts) or not body.verdicts:
            raise HTTPException(422,'请逐条对照引用依据完成复核')
        supported=body.verdicts.count('supported')
        assessment={**body.model_dump(),'supported':supported,'total':len(body.verdicts),
                    'faithfulness':supported/len(body.verdicts),'reviewed_at':store.now()}
        store.execute("UPDATE upstream_turns SET response=json_set(response,'$.review',json(?)) WHERE owner=? AND id=?",
                      (store.dumps(assessment),user['id'],turn))
        return assessment
    return router
