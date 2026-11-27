import "server-only";
import { createHash } from "node:crypto";
import { canCheckWatchLink, directMediaFormat, isDirectFileLink, isResolvableDownload, isResolvablePlayer } from "@/shared/lib/watchSources";
import type { DirectMediaSource, WatchLinkCheck, WatchSourceIdentity, WatchSourceLink } from "@/shared/types/watchSources";
import { resolveContentDownloads } from "./downloadResolver";
import { verifyDirectDownload } from "./downloads";
import { resolveWatchMedia } from "./resolve";
import { resolveHdStreamMedia } from "./hdStream";
import { recordHostOutcome, storeCheck, storedCheck, type StoredCheck } from "./cacheStore";

const cache = new Map<string, StoredCheck>();
const pending = new Map<string, Promise<StoredCheck>>();
/** A working link stays trusted this long; its expiring file and stream URLs never outlive their own expiry. */
export const WORKING_CHECK_MS = 45 * 60_000;
const FAILED_CHECK_MS = 30_000;
const NO_EXPIRY = Number.MAX_SAFE_INTEGER;

/** Serve a stored verdict without any file or player URL that has since expired. */
function serve({ result, watchUntil }: StoredCheck, now: number): WatchLinkCheck {
  const downloads = result.downloads.filter((file) => !file.expiresAt || Date.parse(file.expiresAt) > now + 30_000);
  const { watchUrl, ...rest } = result;
  return { ...rest, downloads, ...(watchUrl && watchUntil > now ? { watchUrl } : {}) };
}
const defaults = { downloads: resolveContentDownloads, direct: verifyDirectDownload, watch: resolveWatchMedia, hls: resolveHdStreamMedia, now: () => Date.now() };

export async function verifiedPlaybackSources(sources: DirectMediaSource[], now = Date.now(), verifyHls = resolveHdStreamMedia) {
  const fresh = sources.filter((source) => !source.expiresAt || Date.parse(source.expiresAt) > now + 30_000);
  const verified = fresh.filter((source) => source.mediaVerified || source.hlsPlaylist);
  const unverified = fresh.filter((source) => source.format === "hls" && !source.hlsPlaylist && !source.mediaVerified);
  return verified.length || !unverified.length ? verified : verifyHls(unverified);
}

/** Cache evidence bound to the saved URL, metadata and exact content identity, in memory and in Mongo. */
export async function checkWatchLink(link: WatchSourceLink, title: string, identity: WatchSourceIdentity,
  dependencies = defaults, force = false): Promise<WatchLinkCheck> {
  const key = createHash("sha256").update(JSON.stringify([identity, title, link])).digest("hex");
  // Injected checks are deliberately isolated from production caches.
  const shared = dependencies === defaults;
  if (force && shared) cache.delete(key);
  const cached = shared ? cache.get(key) : undefined;
  if (cached && Date.parse(cached.result.validUntil) > dependencies.now()) return serve(cached, dependencies.now());
  const inflight = shared ? pending.get(key) : undefined;
  if (inflight) return serve(await inflight, dependencies.now());
  const check = async (): Promise<StoredCheck> => {
    if (shared && !force) {
      const stored = await storedCheck(key, dependencies.now());
      if (stored && Date.parse(stored.result.validUntil) > dependencies.now()) return stored;
    }
    let downloads: WatchLinkCheck["downloads"] = [];
    let available = false;
    let playable = false;
    let watchUrl: string | undefined;
    let watchUntil = NO_EXPIRY;
    try {
      if (canCheckWatchLink(link)) {
        if (isResolvableDownload(link)) downloads = await dependencies.downloads(link, title);
        else if (isDirectFileLink(link.url)) downloads = await dependencies.direct(link, title);
        else if (isResolvablePlayer(link) || directMediaFormat(link.url) === "hls") {
          const sources = await dependencies.watch(link, identity, undefined, title);
          const validated = await verifiedPlaybackSources(sources, dependencies.now(), dependencies.hls);
          playable = available = validated.length > 0;
          watchUrl = validated.find((source) => source.playerUrl)?.playerUrl;
          watchUntil = Math.min(NO_EXPIRY, ...validated.flatMap((source) => source.expiresAt ? [Date.parse(source.expiresAt) - 30_000] : []));
        }
      }
    } catch { /* Unreachable, blocked and unconfirmed sources remain hidden. */ }
    const now = dependencies.now();
    downloads = downloads.filter((file) => !file.expiresAt || Date.parse(file.expiresAt) > now + 30_000);
    available ||= downloads.length > 0;
    // The verdict ("this link works") outlives the signed URLs it was proven with;
    // those are dropped as they expire and fetched again on demand.
    const result: WatchLinkCheck = { linkId: link.id, url: link.url, available, downloads,
      ...(playable ? { playable } : {}),
      ...(watchUrl ? { watchUrl } : {}),
      checkedAt: new Date(now).toISOString(), validUntil: new Date(now + (available ? WORKING_CHECK_MS : FAILED_CHECK_MS)).toISOString() };
    const stored = { result, watchUntil };
    // Feed host health from real checks only; never let the tally slow a check down.
    if (shared && canCheckWatchLink(link)) void recordHostOutcome(link.host, available);
    // Failures stay short-lived and local so a briefly offline host recovers quickly.
    if (shared && available) await storeCheck(key, stored);
    return stored;
  };
  const run = check();
  if (shared) pending.set(key, run);
  try {
    const stored = await run;
    if (shared) {
      const now = dependencies.now();
      for (const [id, value] of cache) if (Date.parse(value.result.validUntil) <= now) cache.delete(id);
      cache.delete(key);
      cache.set(key, stored);
      while (cache.size > 500) cache.delete(cache.keys().next().value!);
    }
    return serve(stored, dependencies.now());
  } finally { if (shared) pending.delete(key); }
}
