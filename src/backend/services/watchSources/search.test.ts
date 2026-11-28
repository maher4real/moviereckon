import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), recent: vi.fn(), remember: vi.fn(), lookup: vi.fn(), skipped: vi.fn(), outcome: vi.fn() }));
vi.mock("./contentImport", () => ({ fetchContentSources: mocks.fetch }));
vi.mock("./cacheStore", () => ({ recentSearch: mocks.recent, rememberSearch: mocks.remember, skippedCatalogs: mocks.skipped, recordCatalogOutcome: mocks.outcome,
  catalogOrigin: async () => null, rememberCatalogOrigin: async () => undefined,
  searchCacheKey: (id: number, type: string, scope?: { season?: number; episode?: number }) => `${type}:${id}:${scope?.season ?? "*"}:${scope?.episode ?? "*"}` }));
vi.mock("./store", () => ({ lookupContentSources: mocks.lookup }));
import { searchContentSources } from "./search";
const config = { baseUrl: "https://new8.hdhub4u.cl", batchSize: 20, concurrency: 3, discoveryPages: 2, refreshHours: 24, budgetMs: 210000 };
beforeEach(() => {
  mocks.recent.mockResolvedValue(null); mocks.remember.mockResolvedValue(undefined);
  mocks.skipped.mockResolvedValue(new Set()); mocks.outcome.mockResolvedValue(undefined);
  for (const provider of ["MOVIESMOD", "BOLLYFLIX", "UHDMOVIES", "MOVIES4U", "ROGMOVIES", "MOVIESDRIVE"]) vi.stubEnv(`WATCH_${provider}_ENABLED`, "false");
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });
describe("independent catalog searches", () => {
  it("keeps streamed results when another catalog fails or returns an older snapshot", async () => {
    vi.stubEnv("WATCH_4KHDHUB_ENABLED", "true");
    const source = { provider: "hdhub", sourcePage: "https://new8.hdhub4u.cl/title/", checkedAt: "2026-10-17T00:00:00Z", title: "Example", links: [] };
    const content = { contentId: 42, contentType: "movie", sources: [source] };
    mocks.fetch.mockImplementation(async (_id, _type, _url, catalog, _deps, emit) => {
      if (catalog.provider === "4khdhub") throw new Error("offline");
      emit({ type: "content", content });
      return { status: "imported", importedPages: 1, errors: 0, content: { ...content, sources: [{ ...source, checkedAt: "2026-10-16T00:00:00Z" }] } };
    });
    const result = await searchContentSources(42, "movie", config, vi.fn());
    expect(result).toMatchObject({ status: "partial", importedPages: 1, errors: 1 });
    expect(result.content.sources[0].checkedAt).toBe(source.checkedAt);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
  it("searches all eight catalogs after early success and preserves other providers when one fails", async () => {
    for (const provider of ["4KHDHUB", "MOVIESMOD", "BOLLYFLIX", "UHDMOVIES", "MOVIES4U", "ROGMOVIES", "MOVIESDRIVE"]) vi.stubEnv(`WATCH_${provider}_ENABLED`, "true");
    mocks.fetch.mockImplementation(async (_id, _type, _url, catalog) => {
      const provider = catalog.provider || "hdhub";
      if (provider === "bollyflix") throw new Error("Provider offline");
      return { status: "imported", importedPages: 1, errors: 0, content: { contentId: 42, contentType: "movie",
        sources: [{ provider, sourcePage: `${catalog.baseUrl}/title/`, title: "Example", checkedAt: "2026-10-24T00:00:00Z", links: [] }] } };
    });
    const result = await searchContentSources(42, "movie", config);
    expect(mocks.fetch).toHaveBeenCalledTimes(8);
    expect(result.content.sources.map((source) => source.provider)).toEqual(["hdhub", "4khdhub", "moviesmod", "uhdmovies", "movies4u", "rogmovies", "moviesdrive"]);
    expect(result).toMatchObject({ status: "partial", importedPages: 7, errors: 1 });
  });
  it("honors disabling the secondary catalog", async () => {
    vi.stubEnv("WATCH_4KHDHUB_ENABLED", "false");
    mocks.fetch.mockResolvedValue({ status: "not_found", importedPages: 0, errors: 0, content: { contentId: 42, contentType: "movie", sources: [] } });
    await searchContentSources(42, "movie", config);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("serves a recent complete search from saved links without crawling, unless forced", async () => {
    const saved = { contentId: 42, contentType: "movie", sources: [{ provider: "hdhub", sourcePage: "https://new8.hdhub4u.cl/title/", title: "Example", checkedAt: null, links: [] }] };
    mocks.recent.mockResolvedValue({ _id: "movie:42:*:*", found: true, searchedAt: new Date("2026-11-27T10:00:00Z") });
    mocks.lookup.mockResolvedValue(saved);
    const emit = vi.fn();
    const result = await searchContentSources(42, "movie", config, emit);
    expect(result).toMatchObject({ cached: true, status: "imported", searchedAt: "2026-11-27T10:00:00.000Z" });
    expect(emit).toHaveBeenCalledWith({ type: "content", content: saved });
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch.mockResolvedValue({ status: "imported", importedPages: 1, errors: 0, content: saved });
    await searchContentSources(42, "movie", config, emit, undefined, undefined, true);
    expect(mocks.recent).toHaveBeenCalledOnce(); expect(mocks.fetch).toHaveBeenCalled();
    expect(mocks.remember).toHaveBeenCalledWith("movie:42:*:*", true);
  });
  it("searches again when the saved links behind a marker are gone, and never remembers a partial search", async () => {
    mocks.recent.mockResolvedValue({ _id: "tv:7:1:2", found: true, searchedAt: new Date() });
    mocks.lookup.mockResolvedValue({ contentId: 7, contentType: "tv", sources: [] });
    mocks.fetch.mockRejectedValue(new Error("offline"));
    const result = await searchContentSources(7, "tv", config, vi.fn(), undefined, { season: 1, episode: 2 });
    expect(mocks.lookup).toHaveBeenCalledWith(7, "tv", 1, 2);
    expect(mocks.fetch).toHaveBeenCalled(); expect(result.status).toBe("partial");
    expect(mocks.remember).not.toHaveBeenCalled();
  });
  it("retries after every catalog was offline instead of caching an empty result", async () => {
    vi.stubEnv("WATCH_4KHDHUB_ENABLED", "false");
    mocks.skipped.mockResolvedValue(new Set(["hdhub"]));
    expect((await searchContentSources(42, "movie", config)).status).toBe("partial");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.remember).not.toHaveBeenCalled();
  });
  it("skips catalogs that keep failing, records each outcome, and tries everything when forced", async () => {
    vi.stubEnv("WATCH_4KHDHUB_ENABLED", "true");
    mocks.skipped.mockResolvedValue(new Set(["4khdhub"]));
    mocks.fetch.mockImplementation(async (_id, _type, _url, catalog) => {
      if (catalog.provider === "4khdhub") throw new Error("offline");
      return { status: "imported", importedPages: 1, errors: 0, content: { contentId: 42, contentType: "movie", sources: [] } };
    });
    const progress = vi.fn();
    const result = await searchContentSources(42, "movie", config, progress);
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: "imported", skipped: ["4khdhub"] });
    expect(progress).toHaveBeenCalledWith(expect.objectContaining({ type: "progress", total: 1 }));
    expect(mocks.outcome).toHaveBeenCalledWith("hdhub", true);
    await searchContentSources(42, "movie", config, vi.fn(), undefined, undefined, true);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    expect(mocks.outcome).toHaveBeenCalledWith("4khdhub", false);
  });
});
