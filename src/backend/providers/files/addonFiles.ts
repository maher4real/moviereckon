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
const MAX_FILES = 6;
const LISTING_TTL_MS = 30 * 60_000;
// The add-on rate-limits quickly; remember failures briefly instead of retrying.
const FAILURE_TTL_MS = 2 * 60_000;

type Selection = Pick<WatchSourceLink, "scope" | "season" | "episode" | "releaseYear" | "codec" | "resolution">;
interface Candidate { url: URL; filename: string }

const listings = new Map<string, { expires: number; candidates: Candidate[] }>();

export function addonStreamUrl(imdbId: string, selection: Selection): string | null {
  if (!/^tt\d{5,10}$/.test(imdbId)) return null;
  if (selection.scope === "movie") return `${ADDON}/config/${CONFIG}/stream/movie/${imdbId}.json`;
  if (selection.scope !== "episode" || selection.season === null || selection.episode === null) return null;
  return `${ADDON}/config/${CONFIG}/stream/series/${imdbId}:${selection.season}:${selection.episode}.json`;
}

/** Only HTTPS Workers mirrors with a plain path are accepted from the add-on's answer. */
function mirrorUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".workers.dev") && !url.username && !url.password && !url.port && !url.hash ? url : null;
  } catch { return null; }
}

/** "Name.2008.720p.mkv [a11 369.5 MB]" → "Name.2008.720p.mkv" */
export function addonFilename(title: unknown): string | null {
  if (typeof title !== "string") return null;
  return title.match(/^(.{1,400}?\.(?:mkv|mp4|webm))(?=\s|$)/i)?.[1]?.trim() ?? null;
}

async function listCandidates(url: string, titles: string[], selection: Selection, request: typeof fetch, signal: AbortSignal) {
  const cached = listings.get(url);
  if (cached && cached.expires > Date.now()) return cached.candidates;
  let candidates: Candidate[] = [];
  let ttl = FAILURE_TTL_MS;
  try {
    const response = await request(url, { headers: { Accept: "application/json", "User-Agent": "MovieReckon-SourceImporter/1.0" }, cache: "no-store", signal });
    if (response.ok) {
      const data = await response.json() as { streams?: unknown };
      const streams = Array.isArray(data.streams) ? data.streams.slice(0, 50) : [];
      candidates = streams.flatMap((stream) => {
        const entry = stream as { url?: unknown; title?: unknown };
        const target = mirrorUrl(entry.url);
        const filename = addonFilename(entry.title);
        // The add-on matched by IMDb ID; still require the filename to name this title (and episode).
        return target && filename && titles.some((title) => filenameMatchesSource(filename, selection, title)) ? [{ url: target, filename }] : [];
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
  dependencies = { request: fetch }): Promise<ResolvedDownload[]> {
  const url = imdbId ? addonStreamUrl(imdbId, selection) : null;
  const names = [...new Set(titles.map((title) => title.trim()).filter(Boolean))];
  if (!url || !names.length) return [];
  const candidates = [...new Map((await listCandidates(url, names, selection, dependencies.request, signal))
    .map((file) => [file.url.href, file])).values()].slice(0, MAX_FILES);
  // Every file is byte-checked before it is shown; mirrors may not redirect elsewhere.
  const results = await Promise.allSettled(candidates.map(({ url: target, filename }) =>
    probeMediaFile(target, filename, { request: dependencies.request, signal })));
  return results.flatMap((result) => result.status === "fulfilled" && result.value.file ? [result.value.file] : []);
}

/** Test hook: listings are cached per process. */
export function clearAddonListingsForTests() { listings.clear(); }
