import { useEffect, useState } from "react";

type Drive = { id: string; label: string; type: string };
type Receipt = { label: string; status: string; name: string };
function DocumentPreview({ id }: { id: string }) {
  const [expanded, setExpanded] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!expanded || content !== null) return;
    const controller = new AbortController();
    setError("");
    fetch("/api/assets/" + encodeURIComponent(id), {
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("读取失败，可重新展开或下载原件");
        const asset = await r.json();
        if (!controller.signal.aborted)
          setContent(typeof asset.content === "string" ? asset.content : "");
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, expanded, content]);
  return (
    <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>查看正文</summary>
      {expanded &&
        (error ? (
          <small role="alert">{error}</small>
        ) : content === null ? (
          <small role="status">正在读取…</small>
        ) : (
          <>
            <pre className="chat-document-preview">
              {content.slice(0, 8000) || "此文件可下载原件查看。"}
            </pre>
            {content.length > 8000 && (
              <small>预览显示前 8,000 字，下载可查看全文。</small>
            )}
          </>
        ))}
    </details>
  );
}
export default function DocumentCards({
  files,
  receipts = {},
}: {
  files: Record<string, string>;
  receipts?: Record<string, Receipt>;
}) {
  const [drives, setDrives] = useState<Drive[]>([]),
    [open, setOpen] = useState(""),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""),
    [selected, setSelected] = useState(""),
    [saved, setSaved] = useState<Record<string, Receipt>>({});
  async function show(id: string) {
    setOpen(id);
    setSelected("");
    setNotice("");
    setBusy(true);
    setDrives([]);
    try {
      const r = await fetch("/api/harness/drives");
      const d = await r.json();
      if (!r.ok) throw Error(String(d.detail));
      setDrives(d);
      if (d.length === 1) setSelected(d[0].id);
      if (!d.length)
        setNotice(
          "当前账号尚未连接网盘。可按操作手册配置 WebDAV 或本机同步目录。",
        );
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save(id: string) {
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch("/api/harness/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_id: id, destination: selected }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(String(d.detail));
      setSaved((old) => ({ ...old, [id]: d }));
      setOpen("");
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="chat-documents">
      {Object.entries(files).map(([id, name]) => {
        const receipt = saved[id] || receipts[id];
        return (
          <section key={id} aria-label={"文档 " + name}>
            <strong>{name}</strong>
            <div>
              <a
                href={"/api/assets/" + encodeURIComponent(id) + "/download"}
                download={name}
              >
                下载文档
              </a>
              <button type="button" disabled={busy} onClick={() => show(id)}>
                保存到网盘
              </button>
            </div>
            <DocumentPreview id={id} />
            {receipt && (
              <small>
                {receipt.label} · {receipt.status}
              </small>
            )}
            {open === id && (
              <div>
                {drives.length > 0 && (
                  <>
                    <select
                      aria-label="目标网盘"
                      value={selected}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      <option value="">选择网盘</option>
                      {drives.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selected || busy}
                      onClick={() => save(id)}
                    >
                      保存
                    </button>
                  </>
                )}
                <small role="status">{busy ? "处理中…" : notice}</small>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setOpen("")}
                >
                  关闭
                </button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
