import "server-only";
import type { ResolvedDownload, WatchSourceLink } from "@/shared/types/watchSources";
import { filenameMatchesSource } from "@/backend/services/downloads/downloads";
import { probeMediaFile } from "./directoryFiles";

/**
 * The 111477 Stremio add-on looks titles up by IMDb ID and answers with named files
 * on Cloudflare Workers mirrors. Its config segment is the base64url of the
 * directory it reads, so this is the same catalog as `directoryFiles`, served from
 * hosts that accept direct range requests from browsers.
 */
const ADDON = "https://st.111477.xyz";
const CONFIG = Buffer.from("https://a.111477.xyz/::sort=file-desc::limit=3").toString("base64url");
export const fileAddons = {
  "111477": { base: `${ADDON}/config/${CONFIG}`, accepts: (url: URL) => url.hostname.endsWith(".workers.dev") },
  plavio: { base: "https://hd.plavio.site", accepts: (url: URL) => url.origin === "https://hd.plavio.site" },
};
type FileAddon = typeof fileAddons[keyof typeof fileAddons];
const MAX_FILES = 6;
const LISTING_TTL_MS = 30 * 60_000;
// The add-on rate-limits quickly; remember failures briefly instead of retrying.
const FAILURE_TTL_MS = 2 * 60_000;

type Selection = Pick<WatchSourceLink, "scope" | "season" | "episode" | "releaseYear" | "codec" | "resolution">;
interface Candidate { url: URL; filename: string }

const listings = new Map<string, { expires: number; candidates: Candidate[] }>();

export function addonStreamUrl(imdbId: string, selection: Selection, addon = fileAddons["111477"]): string | null {
  if (!/^tt\d{5,10}$/.test(imdbId)) return null;
  if (selection.scope === "movie") return `${addon.base}/stream/movie/${imdbId}.json`;
  if (selection.scope !== "episode" || selection.season === null || selection.episode === null) return null;
  return `${addon.base}/stream/series/${imdbId}:${selection.season}:${selection.episode}.json`;
}

/** Each add-on has a separate media origin policy. */
function mirrorUrl(value: unknown, addon: FileAddon): URL | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && addon.accepts(url) && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch { return null; }
}

/** "Name.2008.720p.mkv [a11 369.5 MB]" → "Name.2008.720p.mkv" */
export function addonFilename(title: unknown): string | null {
  if (typeof title !== "string") return null;
  return title.match(/^(.{1,400}?\.(?:mkv|mp4|webm))(?=\s|$)/i)?.[1]?.trim() ?? null;
}

async function listCandidates(url: string, addon: FileAddon, request: typeof fetch, signal: AbortSignal) {
  const cached = listings.get(url);
  if (cached && cached.expires > Date.now()) return cached.candidates;
  let candidates: Candidate[] = [];
  let ttl = FAILURE_TTL_MS;
  try {
    const response = await request(url, { headers: { Accept: "application/json", "User-Agent": "MovieReckon-SourceImporter/1.0" }, cache: "no-store", redirect: "error", signal });
    if (response.ok) {
      const data = await response.json() as { streams?: unknown };
      const streams = Array.isArray(data.streams) ? data.streams.slice(0, 50) : [];
      candidates = streams.flatMap((stream) => {
        if (!stream || typeof stream !== "object") return [];
        const entry = stream as { url?: unknown; title?: unknown; infoHash?: unknown;
          behaviorHints?: { filename?: unknown; notWebReady?: unknown; proxyHeaders?: unknown } };
        const hints = entry.behaviorHints;
        if (entry.infoHash || hints?.notWebReady || hints?.proxyHeaders) return [];
        const target = mirrorUrl(entry.url, addon);
        const filename = addonFilename(hints?.filename) ?? addonFilename(entry.title);
        return target && filename ? [{ url: target, filename }] : [];
      });
      ttl = LISTING_TTL_MS;
    } else await response.body?.cancel();
  } catch (error) {
    if (signal.aborted) throw error;
  }
  listings.set(url, { expires: Date.now() + ttl, candidates });
  while (listings.size > 300) listings.delete(listings.keys().next().value!);
  return candidates;
}

export async function findAddonFiles(imdbId: string | null | undefined, titles: string[], selection: Selection, signal: AbortSignal,
  dependencies = { request: fetch }, addon = fileAddons["111477"]): Promise<ResolvedDownload[]> {
  const url = imdbId ? addonStreamUrl(imdbId, selection, addon) : null;
  const names = [...new Set(titles.map((title) => title.trim()).filter(Boolean))];
  if (!url || !names.length) return [];
  const candidates = [...new Map((await listCandidates(url, addon, dependencies.request, signal))
    .filter(file => names.some(title => filenameMatchesSource(file.filename, selection, title)))
    .map((file) => [file.url.href, file])).values()].slice(0, MAX_FILES);
  // Every file is byte-checked before it is shown; mirrors may not redirect elsewhere.
  const results = await Promise.allSettled(candidates.map(({ url: target, filename }) =>
    probeMediaFile(target, filename, { request: dependencies.request, signal })));
  return results.flatMap((result) => result.status === "fulfilled" && result.value.file ? [result.value.file] : []);
}

/** Test hook: listings are cached per process. */
export function clearAddonListingsForTests() { listings.clear(); }
