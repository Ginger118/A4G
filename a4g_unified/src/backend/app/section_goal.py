"""Goal-driven, read-only planning on one entity in a workbook snapshot."""
import base64
import gzip
import json
import math
import re
from collections import deque
from functools import lru_cache
from typing import Literal

from pydantic import BaseModel, Field

from .local_demo import choose_kes


class GoalRequest(BaseModel):
    entity: str = Field(min_length=3, max_length=300)
    tick: int = Field(1, ge=1)
    threshold: float = Field(60, ge=0, le=100, allow_inf_nan=False)
    metric: Literal['coverage','output_ratio'] = 'coverage'


# Ties between equally short plans prefer the selected tick, then installed models.
# Each role is a child of the coverage goal. Each chosen leaf is equally weighted within it.
ROLES = {
    'identity': ('本体', 'GetBasicElement', 'equipment_basic_information', ('name','synType','stationType','voltageLevel','status')),
    'state': ('状态', 'QueryElementState', 'equipment_state', ('p','q','bus1P','bus1Q','price','eventSign')),
    'system': ('系统状态', 'QueryStateOnDemand', 'get_data_on_demand', ('thermalPower','renewableEnergy')),
    'dynamic': ('动态模型', 'QueryDeviceDynamicEquation', 'equipment_dynamic_parameter', ('T_J','{K_P}','{K_0}')),
    'static': ('静态参数', 'GetElementParam', 'equipment_static_parameter', ('sn','pGmax','pMax','vMax','ratedPower','constructionCost')),
    'trading': ('交易', 'QueryTradingOnDemand', 'get_data_on_demand', ('energyBid@@1','startOutput@@1','chargeEnergyBid@@1','dischargeEnergyBid@@1')),
}
FORMULA = '可观测度 = 100% × 各类（本次已取得的非空代表字段数 ÷ 该类预设代表字段数）的算术平均。每类等权，类内字段等权；0 是有效观测。'


def field_indexes(table):
    """Choose from the schema before consulting any record or cell value."""
    role = table['source']
    order = ROLES[role][3]
    eligible = []
    for i, f in enumerate(table['fields']):
        key = f['key'].strip()
        if key in ('设备ID','模型ID','模型名','设备名') or key.lower().endswith('id'):
            continue
        if role != 'identity' and key == 'name':
            continue
        priority = order.index(key) if key in order else len(order)
        eligible.append((priority,i))
    count = 1 if role == 'dynamic' else 2
    return [i for _,i in sorted(eligible)[:count]]


def _axes(data, family, eid, entity, tick):
    sources = {s['id']: s['file'] for s in data['sources']}
    grouped = {role: [] for role in ROLES}
    names = []
    for ti, t in enumerate(data['tables']):
        role = t['source']
        if t['family'] != family or role not in grouped:
            continue
        matches = [(ri,r) for ri,r in enumerate(t['records']) if r['id'] == eid]
        names.extend(r['name'] for _,r in matches)
        if len(matches) > 1:
            raise ValueError('同一工作表存在多个同键实体，需补充场景或模型实例键')
        ri, r = matches[0] if matches else (None, {})
        for fi in field_indexes(t):
            f = t['fields'][fi]
            row = r.get('row')
            if t['periods']:
                row = next((s[1] for s in r.get('series',[]) if s[0]==fi),None)
            grouped[role].append(dict(
                key=f'{ti}/{fi}', entity=entity, role=role, label=f['key'].strip(), field=f['key'],
                source=sources[role], sheet=t['sheet'], table=t['table'], ti=ti, ri=ri, fi=fi,
                row=row, tick=tick if t['periods'] else None, description=f.get('label'),
            ))
    if not names:
        raise ValueError('当前断面没有该实体键的记录')
    axes = [dict(id=k,label=ROLES[k][0],fields=v) for k,v in grouped.items() if v]
    for axis in axes:
        axis['weight'] = 1 / len(axes)
        for field in axis['fields']:
            field['name'] = names[0]
    return axes, names[0]


def _score(axes, known):
    return sum(axis['weight'] * 100 * sum(f['key'] in known for f in axis['fields']) / len(axis['fields']) for axis in axes)


def _choice(axes, known, used, threshold):
    """Plan optimistically from declared outputs; inspect cells only on execution."""
    # All reads of instance-specific rows depend on resolving its identity.
    ident = next((a for a in axes if a['id'] == 'identity'),None)
    anchor = ident['fields'][0]['key'] if ident else None
    queue = deque([(frozenset(known), ())])
    visited = {frozenset(known)}
    fallback = []
    while queue:
        keys,path = queue.popleft()
        if path and _score(axes, keys) + 1e-9 >= threshold:
            return path[0], f'有限搜索预计 {len(path)} 次读取可达到目标，本次执行首步，读回后重搜。',len(visited)
        if len(path) == 7:
            continue
        for a in axes:
            role = a['id']
            if role in used or role != 'identity' and anchor not in keys:
                continue
            new = keys.union(f['key'] for f in a['fields'])
            if new == keys:
                continue
            if not path:
                fallback.append((_score(axes,new),role))
            if new not in visited and len(visited)<5000:
                visited.add(new)
                queue.append((new, path+(role,)))
    if fallback:
        return max(fallback,key=lambda item:item[0])[1], '可用动作尚可取得目标字段，继续读取并据实计分。',len(visited)
    return None,'已耗尽可执行的相关读取。',len(visited)


def _reader(data, tick):
    @lru_cache(maxsize=None)
    def decode(index):
        v=data['series'][index]
        return v['constant'] if 'constant' in v else json.loads(gzip.decompress(base64.b64decode(v['gzip'])))
    def observe(f):
        if f['ri'] is None:
            return None,'该表缺少同一实体主键的记录'
        t=data['tables'][f['ti']]
        r=t['records'][f['ri']]
        if t['periods']:
            if tick > t['periods']:
                return None,'该源表未导出此时点'
            entry=next((s for s in r['series'] if s[0]==f['fi']),None)
            if entry is None:
                return None,'该记录缺少此字段的时序'
            values=decode(entry[2])
            value=values[tick-1] if isinstance(values,list) else values
        else:
            value=r['values'][f['fi']]
        if value is None or isinstance(value,str) and not value.strip():
            return None,'原表空白'
        return value,''

    return observe


def run_goal(data, digest, req):
    family, sep, eid = req.entity.partition('/')
    if not sep or not eid:
        raise ValueError('实体键应包含设备族及该批导出的实体 ID')
    if req.tick > max((t['periods'] for t in data['tables']), default=0):
        raise ValueError('时点超出本批工作簿范围')
    if req.metric=='output_ratio':
        return _output_ratio(data,digest,req,family,eid)
    axes, name = _axes(data,family,eid,req.entity,req.tick)
    by_role = {a['id']:a for a in axes}
    known, used, events = set(), set(), []
    observe = _reader(data, req.tick)

    score=0.
    while score+1e-9 < req.threshold:
        role,why,explored=_choice(axes,known,used,req.threshold)
        if role is None:
            break
        used.add(role)
        label,method,proto,_=ROLES[role]
        before=len(known)
        got,missing=[],[]
        for f in by_role[role]['fields']:
            value,reason=observe(f)
            if reason:
                missing.append({**f,'reason':reason})
            else:
                known.add(f['key'])
                got.append({**f,'value':value,'knownAfter':len(known),'scoreAfter':_score(axes,known)})
        after=_score(axes,known)
        group='data_domain' if proto=='get_data_on_demand' else 'ontology_manipulation_domain'
        events.append(dict(role=role,label=label,method=method,proto=f'bos-proto/proto/{group}/{proto}.proto',
                           execution='local_export_adapter',before=score,after=after,knownBefore=before,
                           knownAfter=len(known),outputs=got,missing=missing,reason=why,explored=explored))
        score=after
    for axis in axes:
        axis['observed']=sum(f['key'] in known for f in axis['fields'])
        axis['score']=100*axis['observed']/len(axis['fields'])
    reached=score+1e-9>=req.threshold
    reason='目标得分已达到阈值，停止读取。' if reached else '目标未达到。已无可执行的相关读取，请检查缺失的字段或本体主键。'
    return dict(metric='coverage',goal='断面字段可观测度',formula=FORMULA, threshold=req.threshold,entity=req.entity,name=name,tick=req.tick,
                score=score,known=len(known),reached=reached,status='reached' if reached else 'exhausted',reason=reason,
                axes=axes,events=events,digest=digest,execution='local_export_adapter',
                selection='字段按表头预选。本体、静态、状态、系统状态、交易每类选两项；动态模型每张源表选一项。缺行、缺值保留在该类分母中。')


def _power_unit(label):
    # Only an explicit electrical power unit on the exported/domain field is admissible.
    # A machine name, magnitude, or a different family's field does not establish units.
    matches=re.findall(r'\b(MW|kW|GW)\b|(?<!千)(兆瓦|千瓦|吉瓦)', label or '')
    units={a or {'千瓦':'kW','兆瓦':'MW','吉瓦':'GW'}[b] for a,b in matches}
    return next(iter(units)) if len(units)==1 else None


def _output_ratio(data, digest, req, family, eid):
    if family!='syn':
        raise ValueError('此出力占比目标用于同步发电机，请选择已导出的同步机实例')
    tables={t['source']:(ti,t) for ti,t in enumerate(data['tables']) if t['family']==family and t['source'] in {'identity','static','state'}}
    matches=[r for r in tables.get('identity',(-1,{}))[1].get('records',[]) if r['id']==eid]
    if len(matches)!=1:
        raise ValueError('同步机在本批次本体表没有唯一主键')
    name=matches[0]['name']
    files={src['id']:src['file'] for src in data['sources']}
    fields={}
    # Link exactly the same device and tick even when a different tick would meet the goal.
    for role,member in [('static','pGmax'),('state','p')]:
        ti,t=tables.get(role,(None,{}))
        fi=next((i for i,f in enumerate(t.get('fields',[])) if f['key']==member),None)
        rows=[(i,r) for i,r in enumerate(t.get('records',[])) if r['id']==eid]
        ri,row=rows[0] if len(rows)==1 else (None,{})
        definition=t['fields'][fi] if fi is not None else {}
        rownum=row.get('row') if role=='static' else next((s[1] for s in row.get('series',[]) if s[0]==fi),None)
        fields[member]=dict(key=f'{ti}/{fi}',entity=req.entity,name=name,role=role,label=member,
            field=member,description=definition.get('label'),unit=_power_unit(definition.get('label')),
            source=files.get(role),sheet=t.get('sheet'),table=t.get('table'),ti=ti,ri=ri,fi=fi,
            row=rownum,tick=req.tick if role=='state' else None)
    actions=[dict(id=k,inputs=['entity'],outputs=[k]) for k in fields]
    observe=_reader(data,req.tick)
    known={'entity':req.entity}
    used=set()
    events=[]
    seen_values={}
    score=None
    while len(used)<len(actions):
        remaining=[k for k in fields if k not in used]
        action,why,info=choose_kes(actions,known,used,remaining)
        if action is None:
            break
        member=action['id']
        used.add(member)
        f=fields[member]
        value,err=observe(f) if f['fi'] is not None else (None,'源表缺少该字段')
        before=len(seen_values)
        got,missing=[],[]
        if err:
            missing.append({**f,'reason':err})
        else:
            seen_values[member]=value
            known[member]=value
            got.append({**f,'value':value,'knownAfter':len(seen_values),'scoreAfter':None})
        role=f['role']
        label,method,proto,_=ROLES[role]
        events.append(dict(role=role,label=label,method=method,reason=why,
                    proto=f'bos-proto/proto/ontology_manipulation_domain/{proto}.proto', execution='local_export_adapter',
                    before=None,after=None,knownBefore=before,knownAfter=len(seen_values),
                    outputs=got,missing=missing,explored=info['explored_states']))
    p,limit=seen_values.get('p'),seen_values.get('pGmax')
    if any(type(v) not in (int,float) or not math.isfinite(v) for v in (p,limit)):
        reason='缺少同一实例的有限数值分子或分母，无法判定阈值。'
    elif limit<=0:
        reason='静态最大有功出力必须大于零，无法判定阈值。'
    elif not all(f['unit'] for f in fields.values()):
        unknown='、'.join(f['table']+'.'+f['field'] for f in fields.values() if not f['unit'])
        reason=unknown+' 的有功单位待核，暂不能判定出力占比是否达标。'
    else:
        mw={'MW':1,'GW':1000,'kW':.001}
        score=100*(p*mw[fields['p']['unit']])/(limit*mw[fields['pGmax']['unit']])
        reason='该时点出力占比已达到阈值。' if score>=req.threshold else '该时点实测出力占比低于阈值。'
        events[-1]['after']=score
        events[-1]['outputs'][-1]['scoreAfter']=score
    reached=None if score is None else score>=req.threshold
    return dict(metric='output_ratio',goal='同步机有功出力占本机上限',entity=req.entity,name=name,
        tick=req.tick,threshold=req.threshold,score=score,reached=reached,known=len(seen_values),
        status='unverified' if reached is None else 'reached' if reached else 'below',reason=reason,
        formula='同一同步机在所选时点的注入有功 p ÷ 同批静态最大有功出力 pGmax × 100%。保留出力符号；两项须有明确且可换算的功率单位。',
        selection='同一实例主键、一个选定时点，分子取 syn_state.p，分母取 syn_para.pGmax。',
        operands={k:{**f,'value':seen_values.get(k)} for k,f in fields.items()},
        axes=[],events=events,digest=digest,execution='local_export_adapter')
