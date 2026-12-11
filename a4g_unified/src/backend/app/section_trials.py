"""Read-only orchestration experiments on the local BOS export."""
import base64
import gzip
import hashlib
import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .bos.installation import business_path, private_directory, sections_path
from .bos.section_store import section_bytes
from .local_demo import choose_kes
from .section_goal import GoalRequest, run_goal

# (source table, export member). Bid segments share a Domain container, so the
# export member is part of a reading's identity.
FIELDS = {
    'load': ('pq_load_state', 'p'),
    'solar': ('photovoltaic_state', 'p'),
    'wind': ('direct_drive_wind_turbine_state', 'p'),
    'limit': ('interplant_ac_line_para', 'lineStaticActivePowerLimit'),
    'flow': ('interplant_ac_line_state', 'bus1P'),
    'charge': ('battery_storage_trading', 'chargeEnergyBid@@1'),
    'discharge': ('battery_storage_trading', 'dischargeEnergyBid@@1'),
}
TASKS = {
    'load_peak': ('负荷合计峰值', ('load',), 'supply'),
    'residual': ('风光与负荷组合剩余峰值', ('load', 'solar', 'wind'), 'supply'),
    'limit_ratio': ('线路限值比核查', ('limit', 'flow'), 'line'),
    'bids': ('储能首段非零报价数', ('charge', 'discharge'), 'bid'),
}
def load_task_categories():
    model = json.loads(business_path().read_bytes())
    categories = {item['id']: item for item in model['categories']}
    paths = {}
    for key in TASKS:
        link = model['tasks'][key]
        group = categories[link['category']]
        if link['sub'] not in group['sub']:
            raise ValueError(f'无效业务子项 {key}')
        paths[key] = dict(business=group['label'], business_id=group['id'], subbusiness=link['sub'])
    return paths


TASK_CATEGORIES = load_task_categories()
RPC_SERVICE = 'GetDataOnDemandService'
RPC_PROTO = 'bos-proto/proto/data_domain/get_data_on_demand.proto'
RPC_LINES = {'QueryDeviceOnDemand':76,'QueryStateOnDemand':78,'QueryTradingOnDemand':80}


def rpc_for(key):
    if key == 'limit':
        return 'QueryDeviceOnDemand'
    if key in ('charge', 'discharge'):
        return 'QueryTradingOnDemand'
    return 'QueryStateOnDemand'


def rpc_step(name, role, keys, effect):
    return dict(method=RPC_SERVICE+'.'+name, role=role, columns=list(keys), effect=effect,
                source=f'{RPC_PROTO}:{RPC_LINES[name]}', execution='local_export_adapter')


GROUPS = {'supply': ('load', 'solar', 'wind'), 'line': ('limit', 'flow'), 'bid': ('charge', 'discharge')}
POLICIES = {'serial': '逐项读取', 'batch': '批读优先', 'kes': 'KES 反馈搜索'}
CONDITIONS = {'normal': '正常读取', 'batch_off': '模拟批读不可用', 'wind_off': '模拟风电字段不可用', 'tight': '两步预算'}


class Request(BaseModel):
    task: Literal['load_peak', 'residual', 'limit_ratio', 'bids'] = 'residual'
    policy: Literal['serial', 'batch', 'kes'] = 'kes'
    condition: Literal['normal', 'batch_off', 'wind_off', 'tight'] = 'normal'
    start: int = Field(1, ge=1)
    length: int = Field(24, ge=1, le=168)


class Export:
    def __init__(self, path):
        raw = section_bytes(path)
        self.digest = hashlib.sha256(raw).hexdigest()
        self.data = data = json.loads(raw)
        pool = data['series']
        self.columns = {}
        self.paths = {}
        self.master_checks = {}
        tables = {t['table']: t for t in data['tables']}
        lengths = set()
        cache = {}
        for key, (table, member) in FIELDS.items():
            t = tables.get(table)
            rows = {}
            self.columns[key] = rows
            self.paths[key] = table + '.' + member
            if not t:
                continue
            if t['periods']:
                lengths.add(t['periods'])
            base_table = tables.get(t['family'], {})
            masters = {r['id'] for r in base_table.get('records', [])}
            ids = {r['id'] for r in t['records']}
            self.master_checks[key] = (len(ids & masters), len(ids))
            idx = next((i for i, f in enumerate(t['fields']) if f['key'] == member), None)
            if idx is None:
                continue
            self.paths[key] = table + '.' + (t['fields'][idx]['column'] or member)
            for record in t['records']:
                if record['id'] in rows:
                    raise ValueError('断面中存在重复实体键')
                if not t['periods']:
                    rows[record['id']] = record['values'][idx]
                    continue
                entry = next((e for e in record['series'] if e[0] == idx), None)
                if entry is None:
                    rows[record['id']] = None
                    continue
                ref = entry[2]
                if ref not in cache:
                    obj = pool[ref]
                    cache[ref] = obj['constant'] if 'constant' in obj else json.loads(gzip.decompress(base64.b64decode(obj['gzip'])))
                values = cache[ref]
                if isinstance(values, list) and len(values) != t['periods']:
                    raise ValueError('时序长度与表头不一致')
                rows[record['id']] = values
        if len(lengths) != 1:
            raise ValueError('所需时序表没有共享的连续时点范围')
        self.periods = lengths.pop()

    def observe(self, key, start, length):
        """Aggregate full-coverage columns; preserve missing as evidence."""
        rows = self.columns[key]
        count = len(rows) * (1 if key == 'limit' else length)
        if not rows:
            return None, count, '缺少表、字段或实体'
        if key == 'limit' and set(rows) != set(self.columns['flow']):
            return None, count, '线路状态与静态主键集合不齐'+('，且静态有功限值存在空白' if any(v is None for v in rows.values()) else '')
        total = [0.] * length
        for raw in rows.values():
            samples = raw[start-1:start-1+length] if isinstance(raw, list) else [raw] * length
            if any(type(v) not in (int, float) or not math.isfinite(v) for v in samples):
                return None, count, '存在空白或非数值'
            if key == 'limit' and raw <= 0:
                return None, count, '有功限值必须为正'
            for i, v in enumerate(samples):
                total[i] += int(v != 0) if key in ('charge','discharge') else v
        return total, count, ''


def action_catalog(task):
    _, fields, group = TASKS[task]
    actions = [dict(id=k, inputs=['window'], outputs=[k]) for k in fields]
    actions.append(dict(id='batch_'+group, inputs=['window'], outputs=list(GROUPS[group])))
    actions.append(dict(id='compute', inputs=list(fields), outputs=['result']))
    return actions


def derive(task, known, start):
    if task == 'limit_ratio':
        return None, '现场限值与功率的同单位、有效口径尚待确认'
    if task == 'bids':
        trend = [a+b for a,b in zip(known['charge'], known['discharge'])]
        return {'value': int(sum(trend)), 'trend': trend, 'unit': '个非零报价位置'}, ''
    trend = known['load']
    if task == 'residual':
        trend = [l-p-w for l,p,w in zip(trend, known['solar'], known['wind'])]
    peak = max(trend)
    return {'value': peak, 'period': start + trend.index(peak), 'mean': sum(trend)/len(trend),
            'trend': trend, 'unit': '导出有功数值'}, ''


def run(export, req, read=None):
    if req.start + req.length - 1 > export.periods:
        raise ValueError('窗口超出当前断面时点范围')
    read = read or export.observe
    _, required, group = TASKS[req.task]
    actions = action_catalog(req.task)
    by_id = {a['id']: a for a in actions}
    order = (['batch_'+group] if req.policy == 'batch' else []) + list(required) + ['compute']
    known, used, trace = {'window': [req.start,req.length]}, set(), []
    cells = reads = explored = 0
    reason, status = '本工况动作预算已用尽', 'budget'
    for _ in range(2 if req.condition == 'tight' else 8):
        if req.policy == 'kes':
            action, why, info = choose_kes(actions, known, used, ['result'])
            explored += info['explored_states']
        else:
            action = next((by_id[k] for k in order if k not in used and
                           set(by_id[k]['inputs']) <= known.keys() and set(by_id[k]['outputs'])-known.keys()), None)
            why = POLICIES[req.policy]
        if action is None:
            reason, status = '可执行动作已耗尽', 'unavailable'
            break
        key = action['id']
        used.add(key)
        event = dict(action=key, rpcs=[], **TASK_CATEGORIES[req.task], inputs=action['inputs'], outputs=[], fields=[], reason=why, cells=0)
        trace.append(event)
        if key == 'compute':
            result, err = derive(req.task, known, req.start)
            if err:
                reason, status = err, 'missing'
            else:
                known['result'] = result
                event['outputs'] = ['result']
                reason, status = '目标计算完成', 'complete'
            event['effect'] = reason
            break
        reads += 1
        if req.condition == 'batch_off' and key.startswith('batch_'):
            event['effect'] = '模拟批读接口不可用，未返回字段'
            continue
        # Resolve membership once per type within a business read, then obtain values by protocol family.
        targets = {FIELDS[k][0]: export.master_checks.get(k,(0,0)) for k in action['outputs']}
        resolved = '；'.join(f'{table} 主键 {hits}/{total}' for table,(hits,total) in targets.items())
        event['rpcs'].append(rpc_step('QueryDeviceOnDemand', '定位主实体', targets, resolved))
        omitted = []
        outcomes = {}
        for col in action['outputs']:
            event['fields'].append({'table':FIELDS[col][0], 'member':FIELDS[col][1], 'domain':export.paths[col]})
            if req.condition == 'wind_off' and col == 'wind':
                value, cost, err = None, 0, '模拟风电字段不可用'
            else:
                value, cost, err = read(col, req.start, req.length)
            method = rpc_for(col)
            outcomes.setdefault(method, []).append((col, err or '取得字段'))
            cells += cost
            event['cells'] += cost
            if err:
                omitted.append((col, err))
            else:
                known[col] = value
                event['outputs'].append(col)
        for method, members in outcomes.items():
            event['rpcs'].append(rpc_step(method, '读取断面', [k for k,_ in members],
                                          '；'.join(k+' · '+message for k,message in members)))
        event['effect'] = '取得 '+str(len(event['outputs']))+' 个字段'
        if omitted:
            event['effect'] += '；'+'，'.join(err for _,err in omitted)
        missing = [err for col,err in omitted if col in required]
        if missing:
            reason, status = '；'.join(missing), 'missing'
            break
    return dict(task=req.task, policy=req.policy, condition=req.condition, start=req.start,length=req.length,
                **TASK_CATEGORIES[req.task], rpc_steps=sum(len(e['rpcs']) for e in trace),
                status=status, reason=reason, result=known.get('result'), steps=len(trace), reads=reads,
                cells=cells, explored=explored, events=trace, digest=export.digest)


@lru_cache(maxsize=1)
def cached_export(path, inode, size, modified):
    return Export(path)


def current_export():
    path = sections_path()
    stat = path.stat()
    return cached_export(path, stat.st_ino, stat.st_size, stat.st_mtime_ns)


def build_router(actor):
    router = APIRouter(prefix='/api/bos/section-trials',dependencies=[Depends(actor)])

    @router.get('')
    def study():
        try:
            export = current_export()
            directory = private_directory()
            study_path = directory / 'section-study.json' if directory else None
            if study_path and study_path.is_file():
                data = json.loads(study_path.read_bytes())
                if data['digest'] != export.digest:
                    raise HTTPException(409,'断面批次已更换，请重跑策略对照')
            else:
                request = Request(length=min(24, export.periods))
                data = dict(digest=export.digest, periods=export.periods, policies=POLICIES,
                            conditions=CONDITIONS, selected='kes', rpcs={},
                            tasks={key: dict(label=task[0], **TASK_CATEGORIES[key]) for key, task in TASKS.items()},
                            examples=[run(export, request)])
            data['dataMode'] = 'local' if directory else 'demo'
        except FileNotFoundError:
            raise HTTPException(404,'尚未导入本地断面')
        return JSONResponse(data,headers={'Cache-Control':'private, no-store'})

    @router.post('/goal')
    def goal(req: GoalRequest):
        try:
            export = current_export()
            return run_goal(export.data, export.digest, req)
        except FileNotFoundError:
            raise HTTPException(404,'尚未导入本地断面')
        except ValueError as err:
            raise HTTPException(422,str(err))

    @router.post('/run')
    def execute(req:Request):
        try:
            result = run(current_export(), req)
        except FileNotFoundError:
            raise HTTPException(404,'尚未导入本地断面')
        except ValueError as err:
            raise HTTPException(422,str(err))
        return JSONResponse(result,headers={'Cache-Control':'private, no-store'})

    return router
