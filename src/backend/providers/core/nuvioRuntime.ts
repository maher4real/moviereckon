import "server-only";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

interface Listing {
  tmdbId: number;
  type: "movie" | "tv";
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  directory: string;
  html: string;
}

interface CardSearch {
  tmdbId: number;
  type: "movie" | "tv";
  title: string;
  imdbId: string | null;
  season?: number;
  episode?: number;
  year?: number;
  cards: string[];
  details?: { year: string; format: string }[];
}

export type CatalogPlugin = "4khdhub" | "moviesmod" | "uhdmovies";
let active = 0;

/** Offline hints only. The caller must intersect these with validated directory entries. */
export async function yoruProbes(listing: Listing, signal: AbortSignal): Promise<string[]> {
  if (!listing.html || listing.html.length > 512 * 1024) return [];
  return run("dahmermovies", listing, signal);
}

export async function selectCard(id: CatalogPlugin, input: CardSearch, signal: AbortSignal) {
  if (!input.cards.length || input.cards.length > 50) return null;
  const [index] = await run(id, input, signal).catch(() => []);
  return index && /^\d{1,2}$/.test(index) && Number(index) < input.cards.length ? Number(index) : null;
}

async function run(id: CatalogPlugin | "dahmermovies", input: Listing | CardSearch, signal: AbortSignal): Promise<string[]> {
  if (process.env.WATCH_NUVIO_RUNTIME === "false" || signal.aborted || active >= 2 ||
    !existsSync(join(process.cwd(), "scripts", `yoru-${id}.local`))) return [];
  active++;
  try {
    return await new Promise<string[]>((resolve) => {
      const child = execFile(process.execPath, [join(process.cwd(), "scripts/nuvio-runner.cjs"), id], {
        env: { NODE_ENV: "production" }, encoding: "utf8", signal, timeout: 1500, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
      }, (error, stdout) => {
        if (error) return resolve([]);
        try {
          const urls: unknown = JSON.parse(stdout);
          resolve(Array.isArray(urls) ? urls.slice(0, 10).filter(url => typeof url === "string" && url.length <= 2048) : []);
        } catch { resolve([]); }
      });
      child.stdin?.on("error", () => { /* child exited while receiving the listing */ });
      child.stdin?.end(JSON.stringify(input));
    });
  } finally { active--; }
}
