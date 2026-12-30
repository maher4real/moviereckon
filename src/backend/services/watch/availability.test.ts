import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchSourceLink } from "@/shared/types/watchSources";
const mocks = vi.hoisted(() => ({ downloads: vi.fn(), direct: vi.fn(), watch: vi.fn(), hls: vi.fn(), stored: vi.fn(), store: vi.fn(), record: vi.fn() }));
vi.mock("./cacheStore", () => ({ storedCheck: mocks.stored, storeCheck: mocks.store, recordHostOutcome: mocks.record }));
vi.mock("@/backend/services/downloads/downloadResolver", () => ({ resolveContentDownloads: mocks.downloads }));
vi.mock("@/backend/services/downloads/downloads", () => ({ verifyDirectDownload: mocks.direct }));
vi.mock("./resolve", () => ({ resolveWatchMedia: mocks.watch }));
vi.mock("@/backend/providers/players/hdStream", () => ({ resolveHdStreamMedia: mocks.hls }));
import { checkWatchLink, WORKING_CHECK_MS } from "./availability";
import { SourceHttpError } from "./http";
let number = 0;
const base: WatchSourceLink = { id: "file", label: "720p", url: "https://hubcdn.club/file/episode1", host: "hubcdn.club", kind: "download",
  verification: "unverified", quality: "720p", resolution: 720, codec: "H.264", bitDepth: null, size: null,
  formats: [], languages: [], scope: "episode", season: 1, episode: 1, episodeEnd: null };
const identity = { contentId: 42, contentType: "tv" as const };
const file = () => ({ url: "https://storage.example/file", filename: "Example.S01E01.720p.x264.mkv", sizeBytes: 1234,
  contentType: "video/x-matroska", checkedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 90_000).toISOString() });
beforeEach(() => { vi.resetAllMocks(); number++; mocks.downloads.mockResolvedValue([]); mocks.direct.mockResolvedValue([]); mocks.watch.mockResolvedValue([]); mocks.hls.mockResolvedValue([]); mocks.stored.mockResolvedValue(null); mocks.store.mockResolvedValue(undefined); mocks.record.mockResolvedValue(undefined); });
const link = (overrides: Partial<WatchSourceLink> = {}) => ({ ...base, id: `file-${number}`, ...overrides });

describe("working link checks", () => {
  it("returns checked files, coalesces simultaneous checks and keeps the verdict past file expiry", async () => {
    const checked = file(); mocks.downloads.mockResolvedValue([checked]);
    const row = link();
    const [first, second] = await Promise.all([checkWatchLink(row, "Example", identity), checkWatchLink(row, "Example", identity)]);
    expect(first).toEqual(second); expect(first.available).toBe(true); expect(first.downloads).toEqual([checked]);
    expect(Date.parse(first.validUntil) - Date.parse(first.checkedAt)).toBe(WORKING_CHECK_MS);
    expect(mocks.store).toHaveBeenCalledOnce();
    await checkWatchLink(row, "Example", identity); expect(mocks.downloads).toHaveBeenCalledOnce();
    await checkWatchLink({ ...row, url: "https://hubcdn.club/file/changed" }, "Example", identity);
    await checkWatchLink(row, "Example", { ...identity, contentId: 43 });
    expect(mocks.downloads).toHaveBeenCalledTimes(3);
    mocks.downloads.mockResolvedValue([]);
    expect((await checkWatchLink(row, "Example", identity, undefined, true)).available).toBe(false);
    expect(mocks.downloads).toHaveBeenCalledTimes(4);
  });
  it("hides unreachable, expired and unsupported pages without a page-status fallback", async () => {
    mocks.downloads.mockRejectedValueOnce(new Error("503"));
    expect((await checkWatchLink(link(), "Example", identity)).available).toBe(false);
    mocks.downloads.mockResolvedValue([{ ...file(), expiresAt: new Date(Date.now() + 1000).toISOString() }]);
    expect(await checkWatchLink(link({ id: "expired" }), "Example", identity)).toMatchObject({ available: false, failure: "expired" });
    const count = mocks.downloads.mock.calls.length;
    expect((await checkWatchLink(link({ url: "https://ads.example/page" }), "Example", identity)).available).toBe(false);
    expect(mocks.downloads).toHaveBeenCalledTimes(count);
  });
  it("tracks provider rate limits and timeouts separately", async () => {
    mocks.downloads.mockRejectedValueOnce(new SourceHttpError(429)).mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
    expect(await checkWatchLink(link({ id: "rate-limit" }), "Example", identity)).toMatchObject({ available: false, failure: "rate_limited" });
    expect(await checkWatchLink(link({ id: "timeout" }), "Example", identity)).toMatchObject({ available: false, failure: "timeout" });
    expect(mocks.record).toHaveBeenCalledWith(base.host, false, expect.any(Number), "rate_limited");
  });
  it("requires verified media rather than a URL extracted from a player", async () => {
    const row = link({ kind: "watch", url: "https://hdstream4u.com/file/abcdefgh1234" });
    mocks.watch.mockResolvedValue([{ url: "https://cdn.example/movie.m3u8", format: "hls", label: "Auto" }]);
    expect((await checkWatchLink(row, "Example", identity)).available).toBe(false);
    mocks.watch.mockResolvedValue([{ url: "https://cdn.example/movie.m3u8", format: "hls", label: "Auto", hlsPlaylist: "#EXTM3U\nvalidated" }]);
    expect((await checkWatchLink({ ...row, id: "verified-stream" }, "Example", identity)).available).toBe(true);
  });
  it("checks direct files through the restricted storage validator", async () => {
    mocks.direct.mockResolvedValue([file()]);
    const row = link({ url: "https://storage.example/Example.S01E01.720p.mkv" });
    expect((await checkWatchLink(row, "Example", identity)).available).toBe(true);
    expect(mocks.direct).toHaveBeenCalledWith(row, "Example");
    expect(mocks.downloads).not.toHaveBeenCalled();
  });
  it("requires progressive media evidence, returns the canonical player and expires the check with its media", async () => {
    const row = link({ kind: "watch", url: "https://greenmotors.club/?id=abcdefgh" });
    const source = { url: "https://streamtape.com/get_video", format: "mp4", label: "1080p",
      playerUrl: "https://streamtape.com/e/abcdefgh", expiresAt: new Date(Date.now() + 90_000).toISOString() };
    mocks.watch.mockResolvedValue([source]);
    expect((await checkWatchLink(row, "Example", identity)).available).toBe(false);
    mocks.watch.mockResolvedValue([{ ...source, mediaVerified: true }]);
    const result = await checkWatchLink({ ...row, id: "progressive-verified" }, "Example", identity);
    expect(result).toMatchObject({ available: true, watchUrl: source.playerUrl, playbackSources: [{ ...source, mediaVerified: true }] });
    expect(mocks.store.mock.calls[0][1].result).not.toHaveProperty("playbackSources");
    expect(Date.parse(result.validUntil) - Date.parse(result.checkedAt)).toBe(WORKING_CHECK_MS);
    mocks.watch.mockResolvedValue([{ ...source, mediaVerified: true, expiresAt: new Date(Date.now() + 1000).toISOString() }]);
    expect((await checkWatchLink({ ...row, id: "progressive-expired" }, "Example", identity)).available).toBe(false);
  });
  it("reuses a stored verdict across instances but drops its expired URLs", async () => {
    const now = Date.now();
    const row = link();
    mocks.stored.mockResolvedValue({ watchUntil: now - 1000, result: { linkId: row.id, url: row.url, available: true, playable: true,
      watchUrl: "https://player.example/e/old", checkedAt: new Date(now - 60_000).toISOString(), validUntil: new Date(now + 600_000).toISOString(),
      downloads: [{ ...file(), expiresAt: new Date(now - 1000).toISOString() }, { ...file(), url: "https://storage.example/fresh" }] } });
    const result = await checkWatchLink(row, "Example", identity);
    expect(result.available).toBe(true);
    expect(result.watchUrl).toBeUndefined();
    expect(result.downloads.map((item) => item.url)).toEqual(["https://storage.example/fresh"]);
    expect(mocks.downloads).not.toHaveBeenCalled();
  });
  it("never stores failures and skips the stored verdict when forced", async () => {
    const row = link();
    expect((await checkWatchLink(row, "Example", identity)).available).toBe(false);
    expect(mocks.store).not.toHaveBeenCalled();
    mocks.stored.mockResolvedValue({ watchUntil: 0, result: { linkId: row.id, url: row.url, available: true, downloads: [],
      checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 600_000).toISOString() } });
    mocks.downloads.mockResolvedValue([file()]); mocks.stored.mockClear();
    await checkWatchLink(row, "Example", identity, undefined, true);
    expect(mocks.stored).not.toHaveBeenCalled(); expect(mocks.downloads).toHaveBeenCalledTimes(2);
  });
  it("records each real check's outcome against its host, but not cached or unsupported ones", async () => {
    mocks.downloads.mockResolvedValue([file()]);
    const row = link();
    await checkWatchLink(row, "Example", identity);
    await checkWatchLink(row, "Example", identity);
    expect(mocks.record).toHaveBeenCalledOnce(); expect(mocks.record).toHaveBeenCalledWith("hubcdn.club", true);
    await checkWatchLink(link({ url: "https://ads.example/page", host: "ads.example" }), "Example", identity);
    expect(mocks.record).toHaveBeenCalledOnce();
  });
});
