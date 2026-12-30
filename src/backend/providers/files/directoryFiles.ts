import "server-only";
import { yoruProbes } from "../core/nuvioRuntime";
import { load } from "cheerio";
import type { ResolvedDownload, WatchSourceLink } from "@/shared/types/watchSources";
import { filenameMatchesSource } from "@/backend/services/downloads/downloads";
import { fetchSourceDocument } from "@/backend/services/watch/http";

const catalog = "https://a.111477.xyz";
const fileHost = "https://p.111477.xyz";
type Selection = Pick<WatchSourceLink, "scope" | "season" | "episode" | "releaseYear" | "codec" | "resolution">;

export async function findDirectoryFiles(titles: string[], selection: Selection, signal: AbortSignal,
  dependencies = { document: fetchSourceDocument, request: fetch },
  plugin?: { tmdbId: number; title: string; type: "movie" | "tv" }): Promise<ResolvedDownload[]> {
  const names = [...new Set(titles.map((title) => title.trim()))].filter((title) =>
    title.length > 0 && title.length <= 200 && !/[/\\]/.test(title) && [...title].every((character) => character.charCodeAt(0) >= 32) && !/^\.{1,2}$/.test(title));
  const listings = await Promise.allSettled(names.map(async (title) => {
    const locator = encodeURIComponent(title);
    const folder = selection.scope === "movie" ? `/movies/${locator}%20(${selection.releaseYear})/` :
      `/tvs/${locator}/${selection.season === 0 ? "Specials" : `Season%20${selection.season}`}/`;
    const directory = new URL(folder, catalog);
    const result = await dependencies.document(directory.href, catalog, {}, { signal });
    if (result.finalUrl && decodeURI(result.finalUrl) !== decodeURI(directory.href)) return [];
    const $ = load(result.html ?? "");
    const entries = $("a[href]").toArray().flatMap((anchor) => {
      try {
        const url = new URL($(anchor).attr("href") ?? "", directory);
        const path = decodeURIComponent(url.pathname);
        const prefix = decodeURIComponent(folder);
        if (url.origin !== catalog || url.username || url.password || url.search || url.hash || !path.startsWith(prefix)) return [];
        const filename = path.slice(prefix.length);
        return /\.(?:mkv|mp4|webm)$/i.test(filename) && filenameMatchesSource(filename, selection, title) ?
          [{ url, filename, preferred: false }] : [];
      } catch { return []; }
    });
    // Ask Yoru once per title, sharing the same HTML. No guest URL goes to fetch.
    if (!plugin || !entries.length || selection.season === 0 ||
        title !== plugin.title.replaceAll(":", plugin.type === "movie" ? "" : " -").trim()) return entries;
    const probes = await yoruProbes({ ...plugin, year: selection.releaseYear ?? null, season: selection.season,
      episode: selection.episode, directory: directory.href, html: result.html ?? "" }, signal).catch(() => []);
    // Normalize escaped parentheses and brackets without changing the actual target.
    const preferred = new Set(probes.flatMap(value => {
      try { return [decodeURI(value)]; } catch { return []; }
    }));
    for (const entry of entries) entry.preferred = preferred.has(decodeURI(entry.url.href));
    return entries;
  }));
  const options = listings.flatMap((listing) => listing.status === "fulfilled" ? listing.value : []);
  // Keep all native fallback entries eligible, even when the plugin returns nothing.
  options.sort((a, b) => Number(b.preferred) - Number(a.preferred));
  const candidates = [...new Map(options.map((file) => [file.url.href, file])).values()].slice(0, 12);
  const files: ResolvedDownload[] = [];
  let rateLimited = false;
  for (let offset = 0; offset < candidates.length && !signal.aborted && !rateLimited; offset += 4) {
    const probes = candidates.slice(offset, offset + 4).map(({ url, filename }) =>
      probeMediaFile(url, filename, { redirectOrigin: fileHost, request: dependencies.request, signal }));
    for (const result of await Promise.allSettled(probes)) {
      if (result.status !== "fulfilled") continue;
      if (result.value.rateLimited) rateLimited = true;
      if (result.value.file) files.push(result.value.file);
    }
  }
  return files;
}

/**
 * Confirm a URL serves the media its filename claims: a 32-byte range request must
 * return 206 with MP4 (`ftyp`) or Matroska/WebM (EBML) magic bytes. One redirect is
 * followed only to `redirectOrigin`; anything else is rejected.
 */
export async function probeMediaFile(url: URL, filename: string, { redirectOrigin, request, signal }: {
  redirectOrigin?: string; request: typeof fetch; signal: AbortSignal;
}): Promise<{ file: ResolvedDownload | null; rateLimited: boolean }> {
  const probe = (target: URL) => request(target, {
    headers: { Range: "bytes=0-31" }, cache: "no-store", redirect: "manual", signal,
  });
  let response = await probe(url);
  if (response.status === 307 || response.status === 302) {
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location || !redirectOrigin) return { file: null, rateLimited: false };
    const target = new URL(location, url);
    if (target.origin !== redirectOrigin || target.username || target.password || target.hash) return { file: null, rateLimited: false };
    response = await probe(target);
  }
  const rateLimited = response.status === 429;
  const mime = (response.headers.get("content-type") || "").split(";")[0];
  const length = response.headers.get("content-range")?.match(/^bytes 0-31\/(\d+)$/)?.[1];
  if (response.status !== 206 || !length || !/^(?:video\/|application\/octet-stream$)/.test(mime) || !response.body) {
    await response.body?.cancel();
    return { file: null, rateLimited };
  }
  const reader = response.body.getReader();
  const sample = new Uint8Array(32);
  let used = 0;
  try {
    while (used < sample.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, sample.length - used);
      sample.set(part, used);
      used += part.length;
    }
  } finally { await reader.cancel(); }
  const mp4 = String.fromCharCode(...sample.subarray(4, 8)) === "ftyp";
  const ebml = sample[0] === 0x1a && sample[1] === 0x45 && sample[2] === 0xdf && sample[3] === 0xa3;
  if (used !== 32 || (/\.mp4$/i.test(filename) ? !mp4 : !ebml)) return { file: null, rateLimited };
  const sizeBytes = Number(length);
  return { rateLimited, file: {
    url: url.href, filename, sizeBytes: Number.isSafeInteger(sizeBytes) ? sizeBytes : null,
    contentType: mp4 ? "video/mp4" : /\.webm$/i.test(filename) ? "video/webm" : "video/x-matroska",
    checkedAt: new Date().toISOString(), expiresAt: null,
  } };
}
