import { useEffect, useState } from "react";
import "./SoftwareAssets.css";

type Entry = {
  id: string;
  title: string;
  group: string;
  kind: string;
  source: string;
  description: string;
  ready: boolean;
  url: string | null;
};

export default function SoftwareAssets() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [group, setGroup] = useState("全部");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError("");
    (async () => {
      const response = await fetch("/api/workbench-assets", {
        signal: request.signal,
      });
      if (!response.ok)
        throw new Error(
          response.status === 401
            ? "登录已过期，请刷新页面后登录。"
            : "资产目录暂时不可用，请重试。",
        );
      const { items } = (await response.json()) as { items: Entry[] };
      if (!request.signal.aborted) setEntries(items);
    })()
      .catch((e) => {
        if (!request.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [refresh]);
  const groups = Array.from(new Set(entries.map((e) => e.group)));
  const needle = query.normalize("NFKC").trim().toLowerCase();
  const selected = entries.filter(
    (e) =>
      (group === "全部" || e.group === group) &&
      [e.title, e.description, e.source, e.group, e.kind, e.id]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase()
        .includes(needle),
  );
  return (
    <section className="software-assets" aria-labelledby="software-asset-title">
      <header className="software-assets-heading">
        <div>
          <h1 id="software-asset-title">软件资产</h1>
          <p>从工作台进入模型、实验与开发资料。</p>
        </div>
        <label className="software-assets-search">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            aria-label="搜索软件资产"
            placeholder="搜索名称或用途"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </header>
      {error ? (
        <div className="software-assets-empty" role="alert">
          {error}{" "}
          <button type="button" onClick={() => setRefresh((v) => v + 1)}>
            重试
          </button>
        </div>
      ) : loading ? (
        <div role="status">正在读取资产目录…</div>
      ) : (
        <>
          <nav aria-label="资产分类" className="software-assets-filters">
            {["全部", ...groups].map((g) => (
              <button
                type="button"
                aria-pressed={g === group}
                key={g}
                onClick={() => setGroup(g)}
              >
                {g}
              </button>
            ))}
          </nav>
          {groups.map((g) => {
            const items = selected.filter((e) => e.group === g);
            return items.length ? (
              <section className="software-assets-section" key={g}>
                <h2>{g}</h2>
                <div className="software-assets-grid">
                  {items.map((e) => (
                    <article key={e.id}>
                      <div className="software-asset-origin">
                        {e.source} · {e.kind}
                      </div>
                      {e.ready && e.url ? (
                        <a href={e.url}>
                          <h3>{e.title}</h3>
                          <span aria-hidden="true">↗</span>
                        </a>
                      ) : (
                        <h3>{e.title}</h3>
                      )}
                      <p>{e.description}</p>
                      {!e.ready && <small>当前实例未安装此资源</small>}
                    </article>
                  ))}
                </div>
              </section>
            ) : null;
          })}
          {selected.length === 0 && (
            <div className="software-assets-empty" role="status">
              未找到匹配资产。
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setGroup("全部");
                }}
              >
                查看全部
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
