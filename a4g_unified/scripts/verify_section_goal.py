"""Check live workbook planning and regression cases for missing evidence without touching the archive."""
from copy import deepcopy
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src/backend'))
from app.bos.section_store import section_bytes
from app.section_goal import GoalRequest, run_goal
import json
import hashlib


def verify():
    raw=section_bytes(ROOT/'data/private/sections.sqlite3')
    data=json.loads(raw)
    digest=hashlib.sha256(raw).hexdigest()
    tables=[t for t in data['tables'] if t['family']=='syn']
    identity=next(t for t in tables if t['source']=='identity')
    entities={r['name']:r['id'] for r in identity['records']}
    for name, value in [('syn1','100000'),('syn2','6060')]:
        req=GoalRequest(entity='syn/'+entities[name],tick=1)
        result=run_goal(data,digest,req)
        assert result['score']==60 and result['reached'] and result['known']==7
        assert [e['role'] for e in result['events']]==['identity','state','dynamic']
        assert [e['after'] for e in result['events']]==[20,40,60]
        observed=[f for event in result['events'] for f in event['outputs']]
        assert list(range(1,8))==[f['knownAfter'] for f in observed]
        assert len({f['key'] for f in observed})==7
        assert next(f['value'] for f in observed if f['label']=='T_J')==value
        if name=='syn2':
            assert next(f['value'] for f in observed if f['label']=='p')==0
        assert all(f['row'] and f['source'] for f in observed)
        assert run_goal(data,digest,req.model_copy(update={'threshold':0}))['events']==[]
    # Keep the definitions but remove an entity from each source except its identity.
    partial=deepcopy(data)
    for t in partial['tables']:
        if t['family']=='syn' and t['source']!='identity':
            t['records']=[r for r in t['records'] if r['id']!=entities['syn2']]
    result=run_goal(partial,'fixture',req)
    assert result['status']=='exhausted' and result['score']==20 and result['known']==2
    assert len(result['axes'])==5 and all(e['missing'] for e in result['events'][1:])
    assert all(not e['outputs'] for e in result['events'][1:])
    # A missing root record must not unlock downstream reads through a similarly named device.
    identity=next(t for t in partial['tables'] if t['family']=='syn' and t['source']=='identity')
    identity['records']=[r for r in identity['records'] if r['id']!=entities['syn1']]
    partial_result=run_goal(partial,'fixture',req.model_copy(update={'entity':'syn/'+entities['syn1']}))
    assert partial_result['score']==0 and partial_result['status']=='exhausted'
    assert not any(e['outputs'] for e in partial_result['events'])
    for invalid in [req.model_copy(update={'tick':8761}),req.model_copy(update={'entity':'syn/unknown'})]:
        try:
            run_goal(data,digest,invalid)
        except ValueError:
            continue
        raise AssertionError('invalid selection accepted')
    physical=GoalRequest(entity='syn/'+entities['syn1'],tick=1,metric='output_ratio')
    raw_goal=run_goal(data,digest,physical)
    assert raw_goal['known']==2 and raw_goal['score'] is None and raw_goal['reached'] is None
    assert raw_goal['status']=='unverified' and '单位待核' in raw_goal['reason']
    assert raw_goal['operands']['p']['value']==490.32555261803856
    assert raw_goal['operands']['pGmax']['value']==1500 and raw_goal['operands']['pGmax']['unit']=='MW'
    assert all(event['after'] is None for event in raw_goal['events'])
    # Only the fixture declares the numerator unit. Never infer that unit in the live batch.
    calibrated=deepcopy(data)
    state=next(t for t in calibrated['tables'] if t['table']=='syn_state')
    next(f for f in state['fields'] if f['key']=='p')['label']='P (MW)'
    result=run_goal(calibrated,'fixture',physical)
    assert abs(result['score']-100*raw_goal['operands']['p']['value']/1500)<1e-10
    assert result['status']=='below' and not result['reached']
    assert result['events'][-1]['outputs'][-1]['scoreAfter']==result['score']
    result=run_goal(calibrated,'fixture',physical.model_copy(update={'threshold':30}))
    assert result['status']=='reached' and result['reached']
    static=next(t for t in calibrated['tables'] if t['table']=='syn_para')
    static_field=next(i for i,f in enumerate(static['fields']) if f['key']=='pGmax')
    next(r for r in static['records'] if r['id']==entities['syn1'])['values'][static_field]=0
    result=run_goal(calibrated,'fixture',physical)
    assert result['status']=='unverified' and result['score'] is None
    print('Passed: source-bound goals for syn1 and syn2, seven field arrivals, zero-valued observations, threshold stop, missing rows, prerequisite gating, invalid selections, unit-gated output ratios, and thresholds.')


if __name__=='__main__':
    verify()
