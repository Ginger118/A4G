"""V0.2 interface contracts tested through actual ASGI app using a temporary database."""
import os,sys,json,tempfile
from pathlib import Path
from fastapi.testclient import TestClient
ROOT=Path(__file__).resolve().parent
(ROOT / 'evidence').mkdir(exist_ok=True)
sys.path.insert(0,str(ROOT/'src/backend'))
for key in list(os.environ):
    if key.startswith('AGENT_'): os.environ.pop(key)
checks=[]
def check(label,cond):
    assert cond,label
    checks.append(label)
with tempfile.TemporaryDirectory(prefix='a4g-product-') as temp:
    os.environ['AGENT_RUNTIME_DIR']=temp
    from app.main import app
    with TestClient(app) as c:
        shell=c.get('/')
        check('public product application shell served',shell.status_code==200 and 'DENY'==shell.headers.get('X-Frame-Options'))
        check('wave only permits same-origin framing',c.get('/wave/?embed=1&theme=dark').headers['X-Frame-Options']=='SAMEORIGIN')
        check('wave assets served',c.get('/wave/wave.js').status_code==200 and c.get('/wave/graph.json').status_code==200)
        check('project layout requires authentication',c.get('/api/unified/project-layout').status_code==401)
        def login(n):assert c.post('/api/auth/login',json={'username':n,'password':'Agent2026!'}).status_code==200
        login('demo')
        l=c.get('/api/unified/project-layout').json()
        check('empty project layout initialized',l=={'revision':0,'groups':[]})
        run=c.post('/api/unified/runs',json={'prompt':'测试项目记录','strategy':'special'}).json()
        g={'id':'test-project','name':'课程设计','record_keys':['run:'+run['id']]}
        res=c.post('/api/unified/project-layout',json={'revision':0,'groups':[g]})
        check('project creation assigns actual owned run',res.status_code==200 and res.json()['revision']==1)
        check('project persisted and read back',c.get('/api/unified/project-layout').json()=={'revision':1,'groups':[g]})
        check('project stale revision rejected',c.post('/api/unified/project-layout',json={'revision':0,'groups':[]}).status_code==409)
        check('duplicate group membership rejected',c.post('/api/unified/project-layout',json={'revision':1,'groups':[g,{**g,'id':'other'}]}).status_code==422)
        check('unknown record rejected',c.post('/api/unified/project-layout',json={'revision':1,'groups':[dict(g,record_keys=['run:nonexistent'])]}).status_code==422)
        challenge=c.post('/api/chat/stream',json={'question':'测试工作台对话','mode':'demo'})
        check('compact chat uses original SSE contract',challenge.status_code==200 and 'event: done' in challenge.text and 'event: answer_delta' in challenge.text)
        login('reviewer')
        check('record project layout per-account isolation',c.get('/api/unified/project-layout').json()=={'revision':0,'groups':[]})
        check('foreign account cannot assign a run',c.post('/api/unified/project-layout',json={'revision':0,'groups':[g]}).status_code==422)
    # Code-path checks are static, not browser click tests.
    js=(ROOT/'src/frontend/src/main.tsx').read_text(encoding="utf-8")
    uni=(ROOT/'src/frontend/src/components/UnifiedWorkspace.tsx').read_text(encoding="utf-8")
    wave=(ROOT/'wave/wave.js').read_text(encoding="utf-8")
    check('static source: records default folded and product landing route', 'setRecordsOpen]=useState(false)' in js and '<ProductLanding' in js and '<RecordDrawer' in js)
    stage=(ROOT/'src/frontend/src/components/WaveStage.tsx').read_text(encoding="utf-8")
    check('static source: shared workbench sidebar and conversation commands',
          all(marker in uni for marker in ("['chat','对话']","['node','所选节点']","['history','记录与产物']","运行断面 KES","<ToolDialog"))
          and all(retired not in uni for retired in ("['planning','指令规划']","['data','数据']"))
          and '/wave/layers.html?embed=1' in stage and "event.source!==frame.current?.contentWindow" in stage)
    check('static source: embed without run chooses read-only preview','const startView=traceId?' in wave and ':startEmbeddedPreview;' in wave)
result={'count':len(checks),'checks':checks,'scope':'temporary SQLite + actual ASGI API; 3 static UI path checks; no browser'}
(ROOT/'evidence/product-verification-current.json').write_text(json.dumps(result,ensure_ascii=False,indent=2), encoding="utf-8")
print(json.dumps(result,ensure_ascii=False,indent=2))
