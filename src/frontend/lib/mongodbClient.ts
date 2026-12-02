/**
 * MongoDB Backend API Client
 * Uses MongoDB backend exclusively - no fallback to other services.
 *
 * The client is split by area under `./api/*`; this module re-exports all of
 * it so existing imports keep working.
 */
import type { ContentWatchSources, WatchCheckEvent, WatchLinkCheck, DirectMediaSource, FetchContentSourcesResult, ResolvedDownload, SourceMediaType, SourceSearchEvent, WatchSearchScope, WatchSourceIdentity } from "@/shared/types/watchSources";
import { fetchWithAuth } from "./api/http";

export * from "./api/http";
export * from "./api/models";
export * from "./api/auth";
export * from "./api/user";
export * from "./api/feedback";
export * from "./api/comments";
export * from "./api/recommendations";
export * from "./api/meterSources";

export async function resolveDownloadLink(identity: WatchSourceIdentity, linkId: string, signal?: AbortSignal): Promise<ResolvedDownload[]> {
  const response = await fetchWithAuth("/api/watch-sources/resolve", {
    method: "POST", signal, body: JSON.stringify({ ...identity, linkId }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Unable to get this file link");
  if (!Array.isArray(data?.downloads) || !data.downloads.length) throw new Error("No confirmed file link is available");
  return data.downloads;
}

export async function resolveWatchLink(identity: WatchSourceIdentity, linkId: string, signal?: AbortSignal, playback = false): Promise<DirectMediaSource[]> {
  const response = await fetchWithAuth("/api/watch-sources/resolve", {
    method: "POST", signal, body: JSON.stringify({ ...identity, linkId, ...(playback ? { playback: true } : {}) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Unable to load this stream");
  if (!Array.isArray(data?.sources) || !data.sources.length) throw new Error("No direct stream available");
  return data.sources;
}

export async function getWatchSources(
  contentId: number, contentType: SourceMediaType, signal?: AbortSignal,
): Promise<ContentWatchSources> {
  const query = new URLSearchParams({ contentId: String(contentId), contentType });
  const response = await fetchWithAuth(`/api/watch-sources?${query}`, { signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("Watch links are temporarily unavailable");
  if (data?.contentId !== contentId || data?.contentType !== contentType || !Array.isArray(data.sources)) {
    throw new Error("The watch link response was incomplete");
  }
  return data as ContentWatchSources;
}

export async function fetchWatchLinks(
  contentId: number, contentType: SourceMediaType, sourceUrl?: string, signal?: AbortSignal,
): Promise<FetchContentSourcesResult> {
  const response = await fetchWithAuth("/api/watch-sources/fetch", {
    method: "POST", signal,
    body: JSON.stringify({ contentId, contentType, ...(sourceUrl ? { sourceUrl } : {}) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Unable to fetch links right now");
  if (!data?.content || !Array.isArray(data.content.sources)) throw new Error("The link response was incomplete");
  return data as FetchContentSourcesResult;
}

/** Newline-delimited results let the popup show saved and newly imported rows immediately. */
export type HostHealth = Record<string, { ok: number; fail: number }>;

/** Recent link-check success per host; an empty map on any failure. */
export async function getHostHealth(hosts: string[], signal?: AbortSignal): Promise<HostHealth> {
  if (!hosts.length) return {};
  const response = await fetchWithAuth(`/api/watch-sources/health?${new URLSearchParams({ hosts: hosts.slice(0, 40).join(",") })}`, { signal }).catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) : null;
  return data && typeof data.hosts === "object" && data.hosts ? data.hosts as HostHealth : {};
}

export async function searchWatchLinks(
  identity: WatchSourceIdentity & Partial<WatchSearchScope>, onEvent: (event: SourceSearchEvent) => void, signal?: AbortSignal, force = false,
): Promise<FetchContentSourcesResult> {
  const response = await fetchWithAuth("/api/watch-sources/fetch", {
    method: "POST", headers: { Accept: "application/x-ndjson" }, signal, body: JSON.stringify(force ? { ...identity, force: true } : identity),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "Unable to search providers right now");
  }
  return readSourceSearchEvents(response, identity, onEvent, signal);
}

export async function readSourceSearchEvents(
  response: Response, identity: WatchSourceIdentity, onEvent: (event: SourceSearchEvent) => void, signal?: AbortSignal,
): Promise<FetchContentSourcesResult> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Search response was empty");
  const decoder = new TextDecoder();
  let buffer = "";
  let complete: FetchContentSourcesResult | undefined;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as SourceSearchEvent;
    const content = event.type === "content" ? event.content : event.type === "complete" ? event.result?.content : null;
    if (content && (content.contentId !== identity.contentId || content.contentType !== identity.contentType || !Array.isArray(content.sources))) {
      throw new Error("Search returned links for a different title");
    }
    if (event.type === "error") throw new Error(event.message);
    if (event.type === "complete") complete = event.result;
    if (event.type === "progress" || event.type === "content" || event.type === "complete") onEvent(event);
  };
  try {
    while (!complete) {
      if (signal?.aborted) throw signal.reason ?? new DOMException("Request aborted", "AbortError");
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > 4_000_000) throw new Error("Search response was too large");
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
      if (done) { if (buffer.trim()) consume(buffer); break; }
    }
    if (!complete) throw new Error("Search interrupted. Try again to find remaining links.");
    return complete;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

/**
 * Check up to four saved links. With `onCheck`, results stream in one per link as
 * each settles on the server, so working links appear without waiting for the
 * slowest host in the batch; the promise still resolves with every result.
 */
export async function checkWatchLinks(identity: WatchSourceIdentity, linkIds: string[], signal?: AbortSignal, force = false,
  onCheck?: (check: WatchLinkCheck) => void): Promise<WatchLinkCheck[]> {
  // Older TV browsers have AbortController but lack AbortSignal.any/timeout.
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => controller.abort(), 55_000);
  try {
    const response = await fetchWithAuth("/api/watch-sources/check", {
      method: "POST", signal: controller.signal,
      ...(onCheck ? { headers: { Accept: "application/x-ndjson" } } : {}),
      body: JSON.stringify({ ...identity, linkIds, ...(force ? { force: true } : {}) }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      const retryAfter = Number(response.headers.get("Retry-After"));
      throw Object.assign(new Error(data?.error || "Unable to check links"), {
        retryAfterMs: Number.isFinite(retryAfter) ? Math.min(60_000, Math.max(0, retryAfter * 1000)) : 0,
      });
    }
    if (onCheck && response.headers.get("content-type")?.includes("application/x-ndjson")) {
      return await readCheckEvents(response, linkIds, onCheck);
    }
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.checks)) throw new Error("The link check was incomplete");
    for (const check of data.checks as WatchLinkCheck[]) onCheck?.(check);
    return data.checks;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

async function readCheckEvents(response: Response, linkIds: string[], onCheck: (check: WatchLinkCheck) => void): Promise<WatchLinkCheck[]> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The link check was incomplete");
  const decoder = new TextDecoder();
  const checks: WatchLinkCheck[] = [];
  let buffer = "";
  let done = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as WatchCheckEvent;
    if (event.type === "done") { done = true; return; }
    if (event.type !== "check" || !linkIds.includes(event.check?.linkId)) return;
    checks.push(event.check);
    onCheck(event.check);
  };
  try {
    while (!done) {
      const { value, done: ended } = await reader.read();
      buffer += decoder.decode(value, { stream: !ended });
      if (buffer.length > 1_000_000) throw new Error("The link check was too large");
      let end: number;
      while (!done && (end = buffer.indexOf("\n")) >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); }
      if (ended) { if (buffer.trim()) consume(buffer); break; }
    }
    if (!done) throw new Error("The link check was incomplete");
    return checks;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
