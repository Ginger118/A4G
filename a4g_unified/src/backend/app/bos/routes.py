from ..sessions import ensure_writable
from fastapi import APIRouter, Depends, HTTPException

from .. import storage
from . import repository
from .intake import FieldSpec, Intake, Observation, Scope, validate_value, resolve


def explain(result):
    status = result['status']
    if status == 'needs_clarification':
        return '请补充以下条件：\n' + '\n'.join('- '+item for item in result['missing_fields'])
    if status == 'no_observation':
        return '这个字段在指定项目、场景、断面和设备下暂无本地观测。请在 BOS 字段页录入快照观测。'
    field = result['field']['key']
    if status == 'observed':
        observation = result['observation']
        return f"{field} 的最新本地观测为 {observation['value']} {observation['unit'] or ''}。记录时间：{observation['recorded_at']}。"
    target = result['predicate']
    op = {'eq':'=', 'lte':'≤','gte':'≥','lt':'<','gt':'>'}[target['operator']]
    return f"已解析字段目标：{field} {op} {target['value']} {target['unit'] or ''}。这是一条待后续规划的目标条件。"


def build_router(actor):
    router = APIRouter(prefix='/api')

    @router.get('/bos/catalog')
    def catalog(user=Depends(actor)):
        return repository.catalog(user['id'])

    @router.get('/bos/space')
    def space(user=Depends(actor)):
        return repository.space(user['id'])

    @router.get('/bos/revision')
    def revision(user=Depends(actor)):
        return repository.revision(user['id'])

    @router.get('/bos/latest-observations')
    def latest_observations(field_key: str, user=Depends(actor)):
        return repository.latest_observations(user['id'],field_key)

    @router.post('/bos/fields/new', status_code=201)
    def create_field(body: FieldSpec, user=Depends(actor)):
        try:
            return repository.save_field(user['id'], body.model_dump(), create_only=True)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post('/bos/fields')
    def field(body: FieldSpec, user=Depends(actor)):
        try:
            return repository.save_field(user['id'], body.model_dump())
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post('/bos/observations', status_code=201)
    def observation(body: Observation, user=Depends(actor)):
        try:
            return repository.append_observation(user['id'], body, validate_value)
        except KeyError as exc:
            raise HTTPException(404, '字段尚未登记') from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.get('/bos/observations')
    def read_observations(field_key: str, scope: Scope = Depends(), user=Depends(actor)):
        if not all(scope.model_dump().values()):
            raise HTTPException(422, '请提供项目、场景、断面、设备')
        return repository.observations(user['id'], field_key, scope.model_dump())

    @router.post('/intake/resolve')
    def intake(body: Intake, user=Depends(actor)):
        ensure_writable(user['id'],body.session_id)
        result = resolve(user['id'], body)
        if 'status' not in result:
            return result
        request_id = storage.uid('request')
        session_id = body.session_id or storage.uid('upstream')
        answer = explain(result)
        contract = {
            'schema_version':'bos.intent.v1','request_id':request_id,'intent_type':result['route'],
            'status':result['status'],'scope':result['scope'],'missing_fields':result['missing_fields'],
            'goal':{'field_key':result['field']['key'] if result['field'] else None,'predicate':result['predicate']},
            'observation':result['observation'],'constraints':{'execution_authorized':False},
            'downstream_status':'not_connected',
        }
        storage.execute('INSERT INTO upstream_turns VALUES(?,?,?,?,?,?)',
                        (request_id,user['id'],session_id,body.text,
                         storage.dumps({'answer':answer,'contract':contract,'sources':[]}),storage.now()))
        return {'route':result['route'],'session_id':session_id,'answer':answer,'contract':contract}

    return router
