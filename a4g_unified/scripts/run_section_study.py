"""Run paired selection/holdout experiments; audit values with a separate direct pivot."""
import argparse
import base64
import csv
import gzip
import json
import math
import os
import sys
from collections import Counter
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'src/backend'))
from app.section_trials import TASK_CATEGORIES, CONDITIONS, POLICIES, TASKS, RPC_LINES, RPC_PROTO, RPC_SERVICE, Export, Request, run


def reference(path):
    data = json.loads(path.read_bytes())
    tables = {t['table']:t for t in data['tables']}
    @lru_cache(None)
    def unpack(i):
        series = data['series'][i]
        return series['constant'] if 'constant' in series else json.loads(gzip.decompress(base64.b64decode(series['gzip'])))
    @lru_cache(None)
    def curve(table, column, start, length, count=False):
        t = tables[table]
        i = next(i for i,f in enumerate(t['fields']) if f['key']==column)
        selected = [unpack(next(x[2] for x in r['series'] if x[0]==i)) for r in t['records']]
        result=[]
        for tick in range(start-1,start-1+length):
            values = [row[tick] if isinstance(row,list) else row for row in selected]
            if not values or any(type(v) not in (int,float) or not math.isfinite(v) for v in values):
                return None
            result.append(sum(v!=0 for v in values) if count else math.fsum(values))
        return result
    def oracle(task, condition, start, length):
        if task=='limit_ratio':
            # This round has neither a validated dimension contract nor complete positive limits.
            return None
        if task=='residual' and condition=='wind_off':
            return None
        if task=='bids':
            bids = [curve('battery_storage_trading', k, start,length,True) for k in ('chargeEnergyBid@@1','dischargeEnergyBid@@1')]
            if None in bids:return None
            line=list(map(sum,zip(*bids)))
            return sum(line),None,line
        line=curve('pq_load_state','p',start,length)
        if line is None:return None
        if task=='residual':
            solar=curve('photovoltaic_state','p',start,length)
            wind=curve('direct_drive_wind_turbine_state','p',start,length)
            if solar is None or wind is None:return None
            line=[l-(s+w) for l,s,w in zip(line,solar,wind)]
        return max(line),start+line.index(max(line)),line
    return oracle


def review_windows(oracle, folder):
    labels = {'spaced':'等距三点','load_last':'上窗负荷高点','net_last':'上窗剩余高点','net_week':'七窗同位均值'}
    frozen_key = 'frozen_seven'
    stats, examples = {}, []
    loads, residuals = [], []
    def best(values):
        return sorted(range(24),key=lambda i:(-values[i],i))[:3]
    with (folder/'review-windows.csv').open('w',newline='') as f, (folder/'frozen-review.csv').open('w',newline='') as frozen_file:
        writer = csv.writer(f)
        frozen_writer = csv.writer(frozen_file)
        columns = ['fold','window','policy','positions_1_based','peak_position','hit','peak','captured','gap']
        writer.writerow(columns)
        frozen_writer.writerow(columns)
        for n in range(365):
            start=n*24+1
            # Decide from the history up to (but excluding) this next window.
            if n>=7:
                picks={'spaced':[3,11,19], 'load_last':best(loads[-1]), 'net_last':best(residuals[-1]),
                       'net_week':best([math.fsum(column)/7 for column in zip(*residuals[-7:])])}
                if n == 7:
                    # Post-hoc comparator: freeze exactly the warm-up used by the rolling rule.
                    frozen_picks = list(picks['net_week'])
                picks[frozen_key] = frozen_picks
            load=oracle('load_peak','normal',start,24)[2]
            actual=oracle('residual','normal',start,24)[2]
            loads.append(load);residuals.append(actual)
            if n<7:continue
            peak=max(actual); fold='selection' if n<240 else 'holdout'
            block=stats.setdefault(fold,{key:dict(windows=0,hits=0,gap_sum=0.) for key in (*labels,frozen_key)})
            examples.append(dict(window=n+1,start=start,observedPeak=start+actual.index(peak),
                                 predictions={k:[start+i for i in indices] for k,indices in picks.items()}))
            for key,indices in picks.items():
                assert len(set(indices))==3
                captured=max(actual[i] for i in indices)
                hit=int(captured==peak);gap=peak-captured
                values=block[key];values['windows']+=1;values['hits']+=hit;values['gap_sum']+=gap
                destination = frozen_writer if key == frozen_key else writer
                destination.writerow([fold,n+1,key,' '.join(str(i+1) for i in indices),actual.index(peak)+1,hit,peak,captured,gap])
            if n==239:
                winner=min(labels,key=lambda k:(-block[k]['hits'],block[k]['gap_sum']))
    for block in stats.values():
        for entry in block.values():
            entry['mean_gap']=entry.pop('gap_sum')/entry['windows']
    return dict(policies={**labels, frozen_key:'前七窗定点（事后对照）'},summary=stats,selected=winner,
                posthoc=frozen_key, frozenPositions=[i+1 for i in frozen_picks], examples=examples)


def study(source, evidence, summary_path, catalog):
    export = Export(source)
    if export.periods != 8760: raise ValueError('本轮登记的评估需要 8760 时点')
    oracle = reference(source)
    read = lru_cache(maxsize=64)(export.observe)
    definitions = json.loads(catalog.read_bytes())
    rpcs={}
    for method,lineno in RPC_LINES.items():
        rpc, = [r for r in definitions['rpcs'] if r['service']==RPC_SERVICE and r['name']==method]
        assert rpc['source']==f'{RPC_PROTO}:{lineno}'
        rpcs[method]={'method':RPC_SERVICE+'.'+method, **{key:rpc[key] for key in ('signature','note','source','req','resp')}}
    output=dict(digest=export.digest,periods=export.periods, policies=POLICIES,conditions=CONDITIONS,
                tasks={k:dict(label=v[0],**TASK_CATEGORIES[k]) for k,v in TASKS.items()},
                rpcs=rpcs,summary={},conditionsSummary={},tasksSummary={},examples=[])
    evidence.mkdir(parents=True,exist_ok=True)
    keys=['fold','window','task','policy','condition','available','status','correct','value','period','cells','reads','steps','rpc_steps','explored']
    with (evidence/'runs.csv').open('w',newline='') as file:
        writer=csv.DictWriter(file,fieldnames=keys);writer.writeheader()
        for fold,numbers in [('selection', range(240)),('holdout', range(240,365))]:
            sums={p:Counter() for p in POLICIES}
            groups={}; goals={}
            for n in numbers:
                start=1+n*24
                for task in TASKS:
                    for condition in CONDITIONS:
                        truth=oracle(task,condition,start,24)
                        for policy in POLICIES:
                            req=Request(task=task,policy=policy,condition=condition,start=start,length=24)
                            trial=run(export,req,read)
                            result=trial['result']
                            complete=result is not None
                            valid=False
                            if complete and truth is not None:
                                peak,tick,trend=truth
                                valid=(math.isclose(result['value'],peak,abs_tol=1e-7) and result.get('period')==tick
                                       and len(trend)==len(result['trend']) and all(math.isclose(a,b,abs_tol=1e-7) for a,b in zip(result['trend'],trend)))
                            for record in [sums[policy],groups.setdefault(condition,{}).setdefault(policy,Counter()),
                                           goals.setdefault(task,{}).setdefault(policy,Counter())]:
                                record.update(runs=1,available=int(truth is not None),completed=int(valid),
                                              incorrect=int(complete and not valid),expected_stops=int(truth is None and not complete),
                                              missed=int(truth is not None and not complete),**{k:trial[k] for k in ['reads','cells','rpc_steps','steps','explored']})
                            writer.writerow(dict(fold=fold,window=n+1,task=task,policy=policy,condition=condition,available=truth is not None,
                                                 status=trial['status'],correct=valid if complete else truth is None,value=result['value'] if result else None,
                                                 period=result.get('period') if result else None,**{k:trial[k] for k in keys[-5:]}))
                            if n in (0,240,364):output['examples'].append(trial)
            output['summary'][fold]=sums
            output['conditionsSummary'][fold]=groups
            output['tasksSummary'][fold]=goals
            if fold=='selection':
                output['selected']=min(POLICIES,key=lambda p:(sums[p]['incorrect'],-sums[p]['completed'],sums[p]['cells'],sums[p]['reads']))
    output['review']=review_windows(oracle,evidence)
    if any(s['incorrect'] for fold in output['summary'].values() for s in fold.values()):
        raise AssertionError('存在错误完成，不发布本次实验')
    summary_path.parent.mkdir(parents=True,exist_ok=True)
    with NamedTemporaryFile('w',dir=summary_path.parent,delete=False) as temp:
        json.dump(output,temp,ensure_ascii=False,separators=(',',':'),allow_nan=False)
    Path(temp.name).replace(summary_path)
    print(json.dumps(output['summary'],ensure_ascii=False,indent=1))
    print('development selection:', output['selected'])


if __name__=='__main__':
    folder = Path(os.environ.get('A4G_BOS_PRIVATE_DIR') or ROOT/'data/private')
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',type=Path,default=folder/'sections.json')
    parser.add_argument('--summary',type=Path,default=folder/'section-study.json')
    parser.add_argument('--evidence',type=Path,required=True)
    parser.add_argument('--catalog',type=Path,default=folder/'bos_catalog_seed.json')
    args=parser.parse_args();study(args.source,args.evidence,args.summary,args.catalog)
