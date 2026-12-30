import { afterEach, describe, expect, it, vi } from "vitest";
import { runProviders } from "./engine";
import { fileProviders, searchFiles } from "./files";
import { directoryAliases, moviesModSearch, nuvioAdapters } from "./nuvio";
import { clearAddonListingsForTests } from "../files/addonFiles";

const query = {
  imdbId: "tt2085059", titles: ["Black Mirror"],
  selection: { scope: "episode" as const, season: 1, episode: 2, codec: null, resolution: null, releaseYear: null },
};
const file = { url: "https://example.com/a", filename: "Black.Mirror.S01E02.mp4",
  contentType: "video/mp4", sizeBytes: 100000, checkedAt: "2026-01-01", expiresAt: null };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearAddonListingsForTests();
});

describe("hybrid providers", () => {
  it("isolates failures and keeps the preferred mirror even when another finishes first", async () => {
    const first = vi.fn(async () => [file]);
    const results = await searchFiles(query, new AbortController().signal, [
      { kind: "stremio", id: "first", search: first },
      { kind: "directory", id: "offline", search: async () => { throw Error("offline"); } },
      { kind: "nuvio", id: "first", search: first },
      { kind: "directory", id: "other", search: async () => [{ ...file, url: "https://example.com/b" }] },
    ]);
    expect(first).toHaveBeenCalledOnce();
    expect(results).toEqual([file]);
  });

  it("skips cancelled work", async () => {
    const search = vi.fn(async () => []);
    await runProviders([{ id: "a", kind: "catalog", search }], query, AbortSignal.abort());
    expect(search).not.toHaveBeenCalled();
  });

  it("respects repository switches, supported types and native fallback", () => {
    vi.stubEnv("WATCH_NUVIO_REPOS", "d3adlyrocket");
    expect(nuvioAdapters("movie").has("movies4u")).toBe(true);
    expect(nuvioAdapters("tv").has("movies4u")).toBe(false);
    expect(fileProviders(query)[1].kind).toBe("nuvio");
    vi.stubEnv("WATCH_NUVIO_REPOS", "");
    expect(nuvioAdapters("movie").size).toBe(0);
    expect(fileProviders(query)[1].kind).toBe("directory");
    expect(directoryAliases(["Title: Part"], "movie")).toEqual(["Title: Part", "Title Part"]);
    expect(directoryAliases(["Title: Part"], "tv")).toEqual(["Title: Part", "Title - Part"]);
    expect(moviesModSearch("tt0133093", "The Matrix")).toBe("/search/tt0133093");
    expect(moviesModSearch(query.imdbId, "Black Mirror", 1)).toBe("/search/tt2085059%201");
    expect(moviesModSearch(null, "../invalid")).toBeNull();
  });

  it("probes only matching direct files from the opt-in add-on", async () => {
    vi.stubEnv("WATCH_PLAVIO_ENABLED", "false");
    expect(fileProviders(query).map(p => p.id)).toEqual(["111477", "directory"]);
    vi.stubEnv("WATCH_PLAVIO_ENABLED", "true");
    const provider = fileProviders(query).find(p => p.id === "plavio")!;
    const url = "https://hd.plavio.site/media";
    const request = vi.fn<typeof fetch>(async input => {
      if (String(input).includes("/stream/")) return Response.json({ streams: [
        null, { url, title: "Black.Mirror.S01E01.mp4" },
        { url: "https://bad.example.workers.dev/file", title: file.filename },
        { url: url + "2", title: file.filename, behaviorHints: { proxyHeaders: {} } },
        { url: url + "3", title: file.filename, behaviorHints: { notWebReady: true } },
        { url, behaviorHints: { filename: file.filename } },
      ] });
      const bytes = new Uint8Array(32);
      bytes.set([102, 116, 121, 112], 4);
      return new Response(bytes, { status: 206, headers: { "Content-Type": "video/mp4", "Content-Range": "bytes 0-31/100000" } });
    });
    vi.stubGlobal("fetch", request);
    const signal = new AbortController().signal;
    expect(await searchFiles(query, signal, [provider])).toMatchObject([{ url, filename: file.filename }]);
    expect(await searchFiles({ ...query, titles: ["Different"] }, signal, [provider])).toEqual([]);
    expect(request.mock.calls.map(([target]) => String(target))).toEqual([
      "https://hd.plavio.site/stream/series/tt2085059:1:2.json", url,
    ]);
  });
});
