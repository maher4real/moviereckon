import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { findDirectoryFiles } from "../files/directoryFiles";
import { yoruProbes } from "./nuvioRuntime";

const listing = {
  title: "Big Buck Bunny", tmdbId: 1254207, type: "movie" as const,
  year: 2008, season: null, episode: null,
  directory: "https://a.111477.xyz/movies/Big%20Buck%20Bunny%20(2008)/",
  html: "<a href='movie.mp4'>Big.Buck.Bunny.2008.720p.mp4</a>",
};
const signal = new AbortController().signal;

it("skips oversized or cancelled inputs", async () => {
  expect(await yoruProbes(listing, AbortSignal.abort())).toEqual([]);
  expect(await yoruProbes({ ...listing, html: "x".repeat(524289) }, signal)).toEqual([]);
});

describe.runIf(existsSync("scripts/yoru-dahmermovies.local"))("pinned Yoru runtime", () => {
  it("runs movie discovery without a network connection", async () => {
    expect(await yoruProbes(listing, signal)).toEqual([listing.directory + "movie.mp4"]);
  });

  it("uses episode-specific plugin hints but only probes independently matched files", async () => {
    const folder = "/tvs/Black%20Mirror/Season%201/";
    const matching = "Black.Mirror.%282011%29.S01E02.720p.mkv";
    const fallback = "Black.Mirror.S01E02.mkv";
    const html = [fallback, matching, "Black.Mirror.S01E01.720p.mkv", "Other.S01E02.720p.mkv"]
      .map(name => `<a href="${folder}${name}">${name}</a>`).join("") +
      '<a href="https://other.example/a.mp4">Black.Mirror.S01E02.720p.mp4</a>';
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
    await findDirectoryFiles(["Black Mirror"], { scope: "episode", season: 1, episode: 2, codec: null, resolution: null },
      signal, { request, document: async () => ({ html, etag: null, lastModified: null }) },
      { type: "tv", title: "Black Mirror", tmdbId: 42009 });
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([matching, fallback].map(name => "https://a.111477.xyz" + folder + name));
  });
});

describe.runIf(["moviesmod", "uhdmovies"].every(id => existsSync(`scripts/yoru-${id}.local`)))("Yoru post discovery", () => {
  const config = { baseUrl: "https://catalog.example", batchSize: 20, concurrency: 3,
    discoveryPages: 1, refreshHours: 24, budgetMs: 210000 };
  const query = { type: "tv" as const, title: "Black Mirror", tmdbId: 42009, imdbId: "tt2085059", season: 1, episode: 2 };

  it("selects a matching UHDMovies post and discards foreign and sidebar links", async () => {
    const { yoruCatalogPost } = await import("./yoruCatalog");
    const card = (href: string, title = "Black Mirror") =>
      `<article class="latestPost"><h2 class="title"><a href="${href}">${title}</a></h2></article>`;
    const html = card("https://evil.example/black-mirror/") + "<aside>" + card("/advert/") + "</aside>" +
      card("/other/", "Other") + card("/black-mirror/");
    expect(await yoruCatalogPost({ ...config, provider: "uhdmovies" }, html, query)).toBe(config.baseUrl + "/black-mirror/");
  });

  it("uses MoviesMod article links only when the runtime is enabled", async () => {
    const { yoruCatalogPost } = await import("./yoruCatalog");
    const html = '<main id="content_box"><article><a href="/black-mirror/">Season 1</a></article></main>';
    const catalog = { ...config, provider: "moviesmod" as const };
    expect(await yoruCatalogPost(catalog, html, query)).toBe(config.baseUrl + "/black-mirror/");
    vi.stubEnv("WATCH_NUVIO_RUNTIME", "false");
    try { expect(await yoruCatalogPost(catalog, html, query)).toBeNull(); }
    finally { vi.unstubAllEnvs(); }
  });
});

it.runIf(existsSync("scripts/yoru-4khdhub.local"))("matches 4KHDHub title, year and media type", async () => {
  const { yoruCatalogPost } = await import("./yoruCatalog");
  const config = { provider: "4khdhub" as const, baseUrl: "https://4khdhub.one", batchSize: 20,
    concurrency: 3, discoveryPages: 1, refreshHours: 24, budgetMs: 210000 };
  const card = (id: number, format: string, year: number) => `<a class="movie-card" href="/dark-series-${id}/">
    <span class="movie-card-format">${format}</span><p class="movie-card-meta">${year}</p><h3 class="movie-card-title">Dark</h3></a>`;
  const html = card(1, "Movies", 2017) + card(2, "Series", 2010) + card(8713, "Series", 2017);
  expect(await yoruCatalogPost(config, html, { type: "tv", title: "Dark", tmdbId: 70523, imdbId: "tt5753856", year: 2017 }))
    .toBe("https://4khdhub.one/dark-series-8713/");
});
