import React, { useCallback, useEffect, useRef, useState } from "react";
import "./identity.css";

type Provider = { id: string; name: string; enabled: boolean; linked: boolean };
type Options = { teaching: boolean; providers: Provider[] };
type Challenge = { id: string; image: string };
export async function authApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    "/api/auth/" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.detail === "string" ? data.detail : "身份服务暂时不可用",
    );
  return data;
}
export function useIdentity(active: boolean) {
  const [options, setOptions] = useState<Options>({
    teaching: false,
    providers: [],
  });
  const [challenge, setChallenge] = useState<Challenge | null>(null),
    [answer, setAnswer] = useState("");
  const [loadError, setLoadError] = useState(""),
    seq = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++seq.current;
    setChallenge(null);
    setAnswer("");
    setLoadError("");
    try {
      const item = await authApi<Challenge>("challenge");
      if (ticket === seq.current) setChallenge(item);
    } catch {
      if (ticket === seq.current) setLoadError("验证码加载失败，请重试");
    }
  }, []);
  useEffect(() => {
    let valid = true;
    authApi<Options>("options")
      .then((v) => {
        if (valid) setOptions(v);
      })
      .catch(() => {
        if (valid) setLoadError("无法加载登录方式，请刷新页面");
      });
    return () => {
      valid = false;
    };
  }, []);
  useEffect(() => {
    if (active) void refresh();
    return () => {
      ++seq.current;
    };
  }, [active, refresh]);
  return {
    options,
    challenge,
    answer,
    setAnswer,
    refresh,
    loadError,
    proof: { challenge_id: challenge?.id || "", challenge_answer: answer },
  };
}
type Identity = ReturnType<typeof useIdentity>;
export function HumanCheck({
  identity,
  busy = false,
}: {
  identity: Identity;
  busy?: boolean;
}) {
  return (
    <div className="a4g-human">
      <label>
        图形验证码
        <input
          name="captcha"
          value={identity.answer}
          placeholder="输入图中 6 位字符"
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          maxLength={6}
          required
          disabled={busy}
          onChange={(e) => identity.setAnswer(e.target.value)}
        />
      </label>
      <div className="a4g-challenge">
        {identity.challenge && (
          <img
            src={identity.challenge.image}
            width="194"
            height="56"
            alt="登录图形验证码"
          />
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void identity.refresh()}
        >
          {identity.challenge ? "换一张" : "重新加载"}
        </button>
      </div>
      {identity.loadError && <small role="alert">{identity.loadError}</small>}
    </div>
  );
}
export function Providers({
  identity,
  link = false,
  busy,
  choose,
}: {
  identity: Identity;
  link?: boolean;
  busy: boolean;
  choose: (id: string) => void;
}) {
  if (!identity.options.providers.length) return null;
  return (
    <div className="a4g-providers">
      <span>{link ? "可绑定的账号" : "其他登录方式"}</span>
      <div>
        {identity.options.providers.map((p) => (
          <button
            type="button"
            key={p.id}
            disabled={busy || !p.enabled || p.linked}
            onClick={() => choose(p.id)}
          >
            {p.name}
            {p.linked ? " · 已绑定" : p.enabled ? "" : " · 未配置"}
          </button>
        ))}
      </div>
    </div>
  );
}
export function AccountLinks() {
  const [open, setOpen] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const identity = useIdentity(open);
  async function link(provider: string) {
    if (identity.answer.trim().length !== 6) {
      setError("请先填写图形验证码");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await authApi<{ url: string }>(
        "oauth/" + provider + "/start",
        { ...identity.proof, link: true },
      );
      location.assign(result.url);
    } catch (e) {
      setError((e as Error).message);
      void identity.refresh();
      setBusy(false);
    }
  }
  return (
    <section className="card tools-card">
      <button
        className="secondary"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        管理第三方账号绑定
      </button>
      {open && (
        <div className="a4g-linking">
          {identity.options.providers.some((p) => p.enabled && !p.linked) && (
            <HumanCheck identity={identity} busy={busy} />
          )}
          <Providers identity={identity} busy={busy} choose={link} link />
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}
