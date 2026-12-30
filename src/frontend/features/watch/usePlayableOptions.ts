import { useEffect, useRef, useState } from "react";
import type { InlinePlayback } from "@/frontend/features/player/InlineWatchOption";
import { resolveWatchLink } from "@/frontend/api";
import { probePlayback } from "@/frontend/features/player/probePlayback";
import { PLAYBACK_HANDOFF_TTL_MS } from "@/shared/lib/watchSources";

type Candidate = InlinePlayback & { checkedAt: string };
const keyOf = (option: Candidate) => JSON.stringify([option.scope, option.key, option.checkedAt]);
type Verdict = { option?: InlinePlayback; until: number };

async function verify(option: Candidate, signal: AbortSignal): Promise<Verdict> {
  const saved = option.saved;
  const files = option.files ?? (saved && !saved.download ? await resolveWatchLink(
    { contentId: saved.contentId, contentType: saved.contentType }, saved.linkId, signal, true,
  ) : []);
  const verified = await probePlayback(files, signal);
  const first = verified[0];
  if (!first) return { until: 0 };
  return {
    option: { ...option, files: verified },
    until: Math.min(Date.now() + PLAYBACK_HANDOFF_TTL_MS, first.expiresAt ? Date.parse(first.expiresAt) - 5000 : Infinity),
  };
}

/** Keep ongoing probes when another catalog streams in. Never loop on expired or failed links. */
export function usePlayableOptions(options: Candidate[], enabled: boolean) {
  const jobs = useRef(new Map<string, AbortController>());
  const [results, setResults] = useState(new Map<string, Verdict>());
  const [hidden, setHidden] = useState(() => document.hidden);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const active = jobs.current;
    const change = () => { setHidden(document.hidden); setNow(Date.now()); };
    document.addEventListener("visibilitychange", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      active.forEach((job) => job.abort());
      active.clear();
    };
  }, []);
  const pending = options.filter((option) => !results.has(keyOf(option)));
  useEffect(() => {
    const active = jobs.current;
    const queue = enabled && !hidden ? pending : [];
    const wanted = new Set(queue.map(keyOf));
    for (const [key, job] of active) {
      if (!wanted.has(key)) { job.abort(); active.delete(key); }
    }
    for (const option of queue) {
      if (active.size >= 2) break;
      const key = keyOf(option);
      if (active.has(key)) continue;
      const job = new AbortController();
      active.set(key, job);
      void verify(option, job.signal).catch(() => ({ until: 0 })).then((result) => {
        if (job.signal.aborted) return;
        setResults((previous) => new Map(previous).set(key, result));
      });
    }
  }, [enabled, hidden, pending]);
  useEffect(() => {
    const expiry = Math.min(...Array.from(results.values(), (row) => row.until > now ? row.until : Infinity));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [now, results]);
  const playable = new Map<string, InlinePlayback>();
  for (const option of options) {
    const row = results.get(keyOf(option));
    if (row?.option && row.until > now) playable.set(option.key, row.option);
  }
  const reject = (key: string) => {
    const option = options.find((item) => item.key === key);
    if (option) setResults((previous) => new Map(previous).set(keyOf(option), { until: 0 }));
  };
  const refresh = () => {
    jobs.current.forEach((job) => job.abort());
    jobs.current.clear();
    setResults(new Map());
    setNow(Date.now());
  };
  return { playable, reject, refresh, checking: enabled && !hidden && pending.length > 0 };
}
