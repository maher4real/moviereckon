import "server-only";
import { load } from "cheerio";
import type { ResolvedDownload, WatchSourceLink } from "@/shared/types/watchSources";
import { filenameMatchesSource } from "./downloads";
import { fetchSourceDocument } from "./http";

const catalog = "https://a.111477.xyz";
const fileHost = "https://p.111477.xyz";
type Selection = Pick<WatchSourceLink, "scope" | "season" | "episode" | "releaseYear" | "codec" | "resolution">;

export async function findDirectoryFiles(titles: string[], selection: Selection, signal: AbortSignal,
  dependencies = { document: fetchSourceDocument, request: fetch }): Promise<ResolvedDownload[]> {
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
    return $("a[href]").toArray().flatMap((anchor) => {
      try {
        const url = new URL($(anchor).attr("href") ?? "", directory);
        const path = decodeURIComponent(url.pathname);
        const prefix = decodeURIComponent(folder);
        if (url.origin !== catalog || url.username || url.password || url.search || url.hash || !path.startsWith(prefix)) return [];
        const filename = path.slice(prefix.length);
        return /\.(?:mkv|mp4|webm)$/i.test(filename) && filenameMatchesSource(filename, selection, title) ?
          [{ url, filename }] : [];
      } catch { return []; }
    });
  }));
  const options = listings.flatMap((listing) => listing.status === "fulfilled" ? listing.value : []);
  const candidates = [...new Map(options.map((file) => [file.url.href, file])).values()].slice(0, 12);
  const files: ResolvedDownload[] = [];
  let rateLimited = false;
  for (let offset = 0; offset < candidates.length && !signal.aborted && !rateLimited; offset += 4) {
    const probes = candidates.slice(offset, offset + 4).map(async ({ url, filename }): Promise<ResolvedDownload | null> => {
      const probe = (target: URL) => dependencies.request(target, {
        headers: { Range: "bytes=0-31" }, cache: "no-store", redirect: "manual", signal,
      });
      let response = await probe(url);
      if (response.status === 307 || response.status === 302) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) return null;
        const target = new URL(location, url);
        if (target.origin !== fileHost || target.username || target.password || target.hash) return null;
        response = await probe(target);
      }
      if (response.status === 429) rateLimited = true;
      const mime = (response.headers.get("content-type") || "").split(";")[0];
      const length = response.headers.get("content-range")?.match(/^bytes 0-31\/(\d+)$/)?.[1];
      if (response.status !== 206 || !length || !/^(?:video\/|application\/octet-stream$)/.test(mime) || !response.body) {
        await response.body?.cancel();
        return null;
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
      if (used !== 32 || (/\.mp4$/i.test(filename) ? !mp4 : !ebml)) return null;
      const sizeBytes = Number(length);
      return {
        url: url.href, filename, sizeBytes: Number.isSafeInteger(sizeBytes) ? sizeBytes : null,
        contentType: mp4 ? "video/mp4" : /\.webm$/i.test(filename) ? "video/webm" : "video/x-matroska",
        checkedAt: new Date().toISOString(), expiresAt: null,
      };
    });
    for (const result of await Promise.allSettled(probes)) {
      if (result.status === "fulfilled" && result.value) files.push(result.value);
    }
  }
  return files;
}
