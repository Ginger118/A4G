import { useEffect, useRef, useState } from "react";
import { uploadWorkspaceFile, type WorkspaceFile } from "./workspace-files";
import "./harness.css";
import DocumentCards from './DocumentCards';
import {predictDraft} from './rag-intent';

type Skill = { name: string; description: string; source: string };
type Space = { id: string; name: string; file_ids: string[] };
type Tool = { id: string; name: string; description: string };
type Schedule = {
  id: string;
  minutes: number;
  enabled: number;
  next_due: number;
  input: { prompt: string; mode: string };
  last_task?: string;
  last_status?: string;
  last_error?: string;
  task_error?: string;
};
type Task = {
  id: string;
  status: string;
  result: string;
  error: string;
  state: {
    report_id?: string;
    generated_files?: Record<string, string>;
    skill?: string;
    skill_reason?: string;
    drive_receipts?: Record<string,{label:string;status:string;name:string}>;
  };
  events: {
    seq: number;
    type: string;
    title: string;
    payload: Record<string, unknown>;
  }[];
};
type Props = {
  mode: "live" | "demo";
  assets: WorkspaceFile[];
  refresh: () => Promise<unknown>;
};

async function request<T>(
  path: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const response = await fetch("/api" + path, {
    method,
    headers: data === undefined ? {} : { "Content-Type": "application/json" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!response.ok) {
    const err = await response.json();
    throw new Error(
      typeof err.detail === "string" ? err.detail : "输入未通过校验",
    );
  }
  return response.json();
}
const statusNames: Record<string, string> = {
  succeeded: "完成",
  waiting_input: "待补充",
  running: "运行中",
  pending: "排队中",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};
export default function HarnessPanel({ mode, assets, refresh }: Props) {
  const [catalog, setCatalog] = useState<{
    skills: Skill[];
    spaces: Space[];
    tools: Tool[];
  }>({ skills: [], spaces: [], tools: [] });
  const [schedules, setSchedules] = useState<Schedule[]>([]),
    [prompt, setPrompt] = useState(""),
    [space, setSpace] = useState(""),
    [minutes, setMinutes] = useState(60),
    [web, setWeb] = useState(false);
  const [spaceName, setSpaceName] = useState(""),
    [ids, setIds] = useState<string[]>([]),
    [editing, setEditing] = useState("");
  const [taskId, setTaskId] = useState(""),
    [task, setTask] = useState<Task | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState("");
  const [composing,setComposing]=useState(false);
  const [conversation]=useState(()=>crypto.randomUUID());
  const draft=predictDraft(prompt,Boolean(space));
  const kinds={chat:'聊天',upstream:'资料检索',unified:'工作'};
  const importRef = useRef<HTMLInputElement>(null),
    fileRef = useRef<HTMLInputElement>(null);
  async function reload() {
    const [c, s] = await Promise.all([
      request<typeof catalog>("/harness/catalog"),
      request<Schedule[]>("/harness/schedules"),
    ]);
    setCatalog(c);
    setSchedules(s);
  }
  useEffect(() => {
    reload().catch((e) => setMessage(e.message));
    const timer = setInterval(
      () =>
        request<Schedule[]>("/harness/schedules")
          .then(setSchedules)
          .catch(() => {}),
      6000,
    );
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const t = await request<Task>("/tasks/" + taskId);
        if (!alive) return;
        setTask(t);
        if (["pending", "running"].includes(t.status))
          timer = setTimeout(poll, 500);
        else await refresh();
      } catch (e) {
        if (alive) setMessage((e as Error).message);
      }
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [taskId]);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function edit(s?: Space) {
    setEditing(s?.id || "");
    setSpaceName(s?.name || "");
    setIds(s?.file_ids || []);
  }
  async function submit(repeat: boolean) {
    const input = {
      prompt: prompt.trim(),
      mode,
      space_id: space || null,
      web_enabled: web,
    };
    if (repeat) {
      await request("/harness/schedules", "POST", { ...input, minutes });
      await reload();
      setMessage("定时任务已保存");
    } else {
      const job = await request<{ id: string }>("/harness/runs", "POST", {...input,session_id:conversation});
      setTask(null);
      setTaskId(job.id);
    }
  }
  const pending = task && ["pending", "running"].includes(task.status);
  return (
    <section className="harness">
      <header className="page-heading">
        <div>
          <h1>智能体工作台</h1>
          <p>选择资料，运行技能，查看每一步的工具结果。</p>
        </div>
        <a className="secondary uni-download" href="/?view=assets">浏览软件资产 ↗</a>
      </header>
      <div className="harness-layout">
        <div>
          <section className="harness-card">
            <h2>运行任务</h2>
            <label>
              任务指令
              <textarea
                rows={3}
                value={prompt}
                maxLength={6000}
                onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="例如：检索资料空间，摘录线路巡检依据"
              />
            </label>
            <label>
              {prompt.trim()&&<small role="status">{composing||draft.confidence==='pending'?'正在判断意图…':'预计'+kinds[draft.mode]+' · '+draft.reason}</small>}
              资料空间
              <select value={space} onChange={(e) => setSpace(e.target.value)}>
                <option value="">本轮无文件</option>
                {catalog.spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.file_ids.length} 份文件
                  </option>
                ))}
              </select>
            </label>
            <div className="harness-actions">
              <button
                className="primary"
                disabled={busy || !!pending || !prompt.trim()}
                onClick={() => act(() => submit(false))}
              >
                运行任务
              </button>
              <label>
                <input
                  type="checkbox"
                  checked={web}
                  onChange={(e) => setWeb(e.target.checked)}
                />
                允许网页检索
              </label>
              <small>{mode === "live" ? "在线模型" : "本地规则"}</small>
            </div>
            <details>
              <summary>定时运行</summary>
              <label>
                间隔（分钟）
                <input
                  type="number"
                  min={1}
                  max={525600}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                />
              </label>
              <p>
                服务运行时按间隔执行。关机错过的周期会在下次启动时合并为一次。
              </p>
              <button
                className="secondary"
                disabled={busy || !prompt.trim() || minutes < 1}
                onClick={() => act(() => submit(true))}
              >
                保存定时任务
              </button>
            </details>
          </section>
          {message && (
            <p className="harness-status" role="status">
              {message}
            </p>
          )}
          {task && (
            <section className="harness-card">
              <h2>运行结果 · {statusNames[task.status] || task.status}</h2>
              {task.state.skill && (
                <p>
                  技能 <code>{task.state.skill}</code> ·{" "}
                  {task.state.skill_reason === "explicit"
                    ? "显式指定"
                    : task.state.skill_reason === "model"
                      ? "模型选择"
                      : "描述匹配"}
                </p>
              )}
              <pre>{task.error || task.result}</pre>
              <div className="harness-actions">
                {task.state.report_id && (
                  <a href={"/api/assets/" + task.state.report_id + "/download"}>
                    下载报告
                  </a>
                )}
                {task.state.generated_files&&<DocumentCards files={task.state.generated_files} receipts={task.state.drive_receipts}/>}
                <a href={"/api/tasks/" + task.id + "/trace"}>下载执行轨迹</a>
                {pending && (
                  <button
                    className="secondary"
                    onClick={() =>
                      act(async () => {
                        await request(
                          "/tasks/" + task.id + "/cancel",
                          "POST",
                          {},
                        );
                      })
                    }
                  >
                    停止
                  </button>
                )}
              </div>
              {task.events
                .filter((e) =>
                  ["tool_completed", "tool_failed"].includes(e.type),
                )
                .map((e) => (
                  <details key={e.seq}>
                    <summary>
                      {e.type === "tool_failed" ? "失败" : "完成"} · {e.title}
                    </summary>
                    <pre>
                      {JSON.stringify(
                        e.payload.output ?? e.payload.error,
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                ))}
            </section>
          )}
          <section className="harness-card">
            <h2>定时任务</h2>
            {!schedules.length && <p>暂无定时任务。</p>}
            {schedules.map((s) => (
              <article key={s.id}>
                <strong>{s.input.prompt}</strong>
                <p>
                  {s.input.mode === "demo" ? "本地规则" : "在线模型"} · 每{" "}
                  {s.minutes} 分钟 ·{" "}
                  {s.enabled
                    ? "下次 " + new Date(s.next_due * 1000).toLocaleString()
                    : "已暂停"}
                </p>
                {(s.last_error || s.task_error) && (
                  <p>{s.last_error || s.task_error}</p>
                )}
                <div className="harness-actions">
                  {s.last_task && (
                    <button
                      className="secondary"
                      onClick={() => setTaskId(s.last_task!)}
                    >
                      最近运行 · {statusNames[s.last_status || ""]}
                    </button>
                  )}
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await request("/harness/schedules/" + s.id, "PATCH", {
                          enabled: !s.enabled,
                        });
                        await reload();
                      })
                    }
                  >
                    {s.enabled ? "暂停" : "恢复"}
                  </button>
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await request("/harness/schedules/" + s.id, "DELETE");
                        await reload();
                      })
                    }
                  >
                    移除计划
                  </button>
                </div>
              </article>
            ))}
          </section>
        </div>
        <div>
          <section className="harness-card">
            <h2>Skills</h2>
            <input
              hidden
              type="file"
              accept=".md,.zip"
              ref={importRef}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f)
                  act(async () => {
                    const r = await fetch(
                      "/api/harness/skills?filename=" +
                        encodeURIComponent(f.name),
                      { method: "POST", body: f },
                    );
                    const d = await r.json();
                    if (!r.ok) throw new Error(d.detail);
                    await reload();
                    setMessage("已导入 $" + d.name);
                  });
              }}
            />
            <button
              className="secondary"
              disabled={busy}
              onClick={() => importRef.current?.click()}
            >
              导入 SKILL.md 或 ZIP
            </button>
            {catalog.skills.map((s) => (
              <article key={s.name}>
                <code>${s.name}</code>
                <small>
                  {s.source === "project" ? "项目技能" : "我的技能"}
                </small>
                <p>{s.description}</p>
                <div className="harness-actions">
                  <button
                    className="secondary"
                    onClick={() =>
                      setPrompt(
                        "$" +
                          s.name +
                          " " +
                          prompt.replace(/^\$[a-z0-9-]+\s*/, ""),
                      )
                    }
                  >
                    使用
                  </button>
                  <button
                    className="secondary"
                    onClick={() =>
                      act(async () => {
                        const d = await request<{
                          instructions: string;
                          resources: string[];
                        }>("/harness/skills/" + s.name);
                        setDetail(
                          d.instructions + "\n" + d.resources.join("\n"),
                        );
                      })
                    }
                  >
                    查看说明
                  </button>
                  {s.source === "import" && (
                    <a href={"/api/harness/skills/" + s.name + "/download"}>
                      下载原包
                    </a>
                  )}
                  {s.source === "import" && (
                    <button
                      className="secondary"
                      onClick={() =>
                        act(async () => {
                          await request("/harness/skills/" + s.name, "DELETE");
                          setDetail("");
                          await reload();
                        })
                      }
                    >
                      移除
                    </button>
                  )}
                </div>
              </article>
            ))}
            {detail && <pre>{detail}</pre>}
          </section>
          <section className="harness-card">
            <h2>资料空间</h2>
            {catalog.spaces.map((s) => (
              <button className="secondary" key={s.id} onClick={() => edit(s)}>
                {s.name} · 编辑
              </button>
            ))}
            <label>
              空间名称
              <input
                value={spaceName}
                maxLength={80}
                onChange={(e) => setSpaceName(e.target.value)}
                placeholder="例如：线路巡检"
              />
            </label>
            <div className="harness-files">
              {assets.map((a) => (
                <label key={a.id}>
                  <input
                    type="checkbox"
                    checked={ids.includes(a.id)}
                    onChange={(e) =>
                      setIds((old) =>
                        e.target.checked
                          ? [...old, a.id]
                          : old.filter((i) => i !== a.id),
                      )
                    }
                  />
                  {a.name}
                </label>
              ))}
            </div>
            <input
              type="file"
              multiple
              hidden
              ref={fileRef}
              onChange={(e) => {
                const all = Array.from(e.target.files || []);
                e.target.value = "";
                act(async () => {
                  try {
                    for (const f of all) {
                      const { asset } = await uploadWorkspaceFile(f);
                      setIds((old) => [...new Set([...old, asset.id])]);
                    }
                  } finally {
                    await refresh();
                  }
                });
              }}
            />
            <div className="harness-actions">
              <button
                className="secondary"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                添加文件
              </button>
              <button
                className="primary"
                disabled={busy || !spaceName.trim()}
                onClick={() =>
                  act(async () => {
                    const s = await request<Space>(
                      "/harness/spaces" + (editing ? "/" + editing : ""),
                      editing ? "PUT" : "POST",
                      { name: spaceName, file_ids: ids },
                    );
                    await reload();
                    setSpace(s.id);
                    edit();
                    setMessage("已保存资料空间");
                  })
                }
              >
                {editing ? "保存修改" : "创建空间"}
              </button>
              {editing && (
                <button className="secondary" onClick={() => edit()}>
                  取消编辑
                </button>
              )}
            </div>
          </section>
          <details className="harness-card">
            <summary>可调用工具 · {catalog.tools.length}</summary>
            {catalog.tools.map((t) => (
              <article key={t.id}>
                <strong>{t.name}</strong>
                <code>{t.id}</code>
                <p>{t.description}</p>
              </article>
            ))}
          </details>
        </div>
      </div>
    </section>
  );
}
