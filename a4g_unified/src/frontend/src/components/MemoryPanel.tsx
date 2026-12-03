import {useEffect, useRef, useState} from 'react';
import './memory-panel.css';

type Entry = {id: string; text: string; updated: string};
type Snapshot = {enabled: boolean; history_enabled: boolean; items: Entry[]};

async function request(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Snapshot> {
  const response = await fetch('/api/memory' + path, {
    method, signal, credentials: 'same-origin',
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(typeof detail.detail === 'string' ? detail.detail : '记忆读取或保存失败，请重试。');
  }
  return response.json();
}

export default function MemoryPanel({onClose}: {onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [pending, setPending] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request('', 'GET', undefined, controller.signal).then(setSnapshot).catch(e => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [attempt]);
  async function save(path: string, method: string, body?: unknown) {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError('');
    try {
      setSnapshot(await request(path, method, body));
      setActive(null);
      setRemoving('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  function edit(id: string, value: string) {
    setActive(id);
    setDraft(value);
    setRemoving('');
  }
  const form = <form className="memory-editor" onSubmit={e => {
    e.preventDefault();
    if (draft.trim() && active !== null) void save(active === 'new' ? '/items' : '/items/' + encodeURIComponent(active), active === 'new' ? 'POST' : 'PATCH', {text: draft.trim()});
  }}>
    <label>记忆内容<textarea autoFocus required value={draft} onChange={e => setDraft(e.target.value)} placeholder="例如：解释电力概念时先给一个例子。"/></label>
    <div><button type="button" disabled={pending} onClick={() => setActive(null)}>取消</button><button className="primary" disabled={pending || !draft.trim()}>保存记忆</button></div>
  </form>;
  return <dialog className="memory-panel" aria-labelledby="memory-title" ref={dialog} onCancel={e => {e.preventDefault(); onClose();}}>
    <header><h2 id="memory-title">记忆管理</h2><button type="button" aria-label="关闭记忆管理" onClick={onClose}>关闭</button></header>
    {error && <p role="alert">{error} {!snapshot && <button onClick={() => setAttempt(n => n+1)}>重试</button>}</p>}
    {!snapshot && !error && <p role="status">正在读取记忆…</p>}
    {snapshot && <>
      <div className="memory-setting"><div><h3>使用个人记忆</h3><p>在聊天中沿用个人偏好与同项目的相关记录。关闭后暂停自动保存偏好和这两类引用。</p></div>
        <button type="button" className="memory-switch" role="switch" aria-label="使用个人记忆" aria-checked={snapshot.enabled} disabled={pending} onClick={() => void save('/settings','PATCH',{enabled:!snapshot.enabled})}>{snapshot.enabled ? '已开启' : '已关闭'}</button></div>
      <div className="memory-setting"><div><h3>引用以往的对话</h3><p>在未归入项目的聊天里，参考其他未归项目对话中的相关内容。</p></div>
        <button type="button" className="memory-switch" role="switch" aria-label="引用以往的对话" aria-checked={snapshot.history_enabled} disabled={pending} onClick={() => void save('/settings','PATCH',{history_enabled:!snapshot.history_enabled})}>{snapshot.history_enabled ? '已开启' : '已关闭'}</button></div>
      <div className="memory-list-head"><h3>已保存的记忆 <small>{snapshot.items.length}</small></h3><button disabled={pending} onClick={() => edit('new','')}>添加记忆</button></div>
      {active === 'new' && form}
      {!snapshot.items.length && active !== 'new' && <p>可以在聊天里说「记住，我更喜欢用表格比较方案」。</p>}
      <ul>{snapshot.items.map(item => <li key={item.id}>
        {active === item.id ? form : <><span>{item.text}</span><div>{removing === item.id
          ? <><button disabled={pending} onClick={() => setRemoving('')}>取消</button><button disabled={pending} onClick={() => void save('/items/'+encodeURIComponent(item.id),'DELETE')}>确认删除</button></>
          : <><button disabled={pending} onClick={() => edit(item.id,item.text)}>编辑</button><button disabled={pending} onClick={() => {setActive(null);setRemoving(item.id);}}>删除</button></>}</div></>}
      </li>)}</ul>
      <footer><h3>项目上下文</h3><p>将相关对话归入同一项目，聊天时可引用其中的相关记录。资料检索仍按本轮可用文档作答。</p></footer>
    </>}
  </dialog>;
}
