import { beforeEach, describe, expect, it, vi } from "vitest";
import { addonFilename, addonStreamUrl, clearAddonListingsForTests, findAddonFiles } from "./addonFiles";
import { filenameMatchesSource } from "@/backend/services/downloads/downloads";

const episode = { scope: "episode" as const, season: 1, episode: 1, releaseYear: null, codec: null, resolution: null };
const movie = { scope: "movie" as const, season: null, episode: null, releaseYear: 2008, codec: null, resolution: null };
const mp4 = new Uint8Array(32); mp4.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);
const mkv = new Uint8Array(32); mkv.set([0x1a, 0x45, 0xdf, 0xa3]);
const partial = (bytes: Uint8Array, status = 206) => new Response(Uint8Array.from(bytes), { status,
  headers: { "content-type": "application/octet-stream", "content-range": "bytes 0-31/355856562" } });
const listing = (streams: unknown[]) => Response.json({ streams });
const signal = () => new AbortController().signal;
beforeEach(() => clearAddonListingsForTests());

describe("111477 add-on files", () => {
  it("builds movie and exact-episode routes from an IMDb ID and nothing else", () => {
    expect(addonStreamUrl("tt1254207", movie)).toBe("https://st.111477.xyz/config/aHR0cHM6Ly9hLjExMTQ3Ny54eXovOjpzb3J0PWZpbGUtZGVzYzo6bGltaXQ9Mw/stream/movie/tt1254207.json");
    expect(addonStreamUrl("tt2085059", episode)).toMatch(/\/stream\/series\/tt2085059:1:1\.json$/);
    expect(addonStreamUrl("tt2085059", { ...episode, episode: null })).toBeNull();
    expect(addonStreamUrl("../../etc", movie)).toBeNull();
    expect(addonFilename("Big.Buck.Bunny.2008.720p.BluRay.x264.mkv [a11 369.5 MB]")).toBe("Big.Buck.Bunny.2008.720p.BluRay.x264.mkv");
    expect(addonFilename("Black Mirror (2011) - S01E01 - The National Anthem [Bluray-1080p][x264]-FilmHD.mkv")).toBe(
      "Black Mirror (2011) - S01E01 - The National Anthem [Bluray-1080p][x264]-FilmHD.mkv");
    expect(addonFilename("Some page")).toBeNull();
    // Real names returned by the add-on for the sample titles.
    expect(filenameMatchesSource("Black Mirror (2011) - S01E01 - The National Anthem [Bluray-1080p][DTS 5.1][x264]-FilmHD.mkv", episode, "Black Mirror")).toBe(true);
    expect(filenameMatchesSource("Big.Buck.Bunny.2008.1080p.x264-60fps FIXED.mp4", movie, "Big Buck Bunny")).toBe(true);
  });

  it("keeps only byte-verified files on Workers mirrors that name this title", async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://st.111477.xyz/")) return listing([
        { title: "Big.Buck.Bunny.2008.1080p.x264-60fps.mp4 [a11 339.4 MB]", url: "https://odd-violet.example.workers.dev/d/a" },
        { title: "Big.Buck.Bunny.2008.720p.BluRay.x264.mkv [a11 369.5 MB]", url: "https://fancy-snow.example.workers.dev/d/b" },
        { title: "Big.Buck.Bunny.2008.480p.mkv", url: "https://evil.example/d/c" },
        { title: "Big.Buck.Bunny.2008.480p.mkv", url: "http://plain.example.workers.dev/d/d" },
        { title: "Other.Movie.2008.1080p.mp4", url: "https://other.example.workers.dev/d/e" },
        { title: "Big.Buck.Bunny.2008.2160p.mp4", url: "https://broken.example.workers.dev/d/f" },
      ]);
      if (url.endsWith("/d/a")) return partial(mp4);
      if (url.endsWith("/d/b")) return partial(mkv);
      return new Response("Forbidden", { status: 403 });
    });
    const files = await findAddonFiles("tt1254207", ["Big Buck Bunny"], movie, signal(), { request });
    expect(files).toMatchObject([
      { url: "https://odd-violet.example.workers.dev/d/a", contentType: "video/mp4", sizeBytes: 355856562 },
      { url: "https://fancy-snow.example.workers.dev/d/b", contentType: "video/x-matroska" },
    ]);
    const probed = request.mock.calls.map((call) => String(call[0])).filter((url) => !url.startsWith("https://st."));
    expect(probed).toEqual(["https://odd-violet.example.workers.dev/d/a", "https://fancy-snow.example.workers.dev/d/b", "https://broken.example.workers.dev/d/f"]);
    expect(request.mock.calls[1][1]).toMatchObject({ headers: { Range: "bytes=0-31" }, redirect: "manual" });
  });

  it("rejects other episodes and mirrors that redirect, and caches the listing", async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.startsWith("https://st.111477.xyz/")) return listing([
        { title: "Black.Mirror.S01E02.1080p.mkv", url: "https://a.example.workers.dev/d/2" },
        { title: "Black.Mirror.S01E01.1080p.mkv", url: "https://b.example.workers.dev/d/1" },
        { title: "Black.Mirror.S01E01.720p.mkv", url: "https://c.example.workers.dev/d/1" },
      ]);
      if (url.startsWith("https://c.")) return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/file" } });
      return partial(mkv);
    });
    const first = await findAddonFiles("tt2085059", ["Black Mirror"], episode, signal(), { request });
    expect(first.map((file) => file.filename)).toEqual(["Black.Mirror.S01E01.1080p.mkv"]);
    await findAddonFiles("tt2085059", ["Black Mirror"], episode, signal(), { request });
    expect(request.mock.calls.filter((call) => String(call[0]).startsWith("https://st.")).length).toBe(1);
  });

  it("returns nothing without an IMDb ID or when the add-on is rate-limited", async () => {
    const request = vi.fn<typeof fetch>(async () => new Response("error code: 1015", { status: 429 }));
    expect(await findAddonFiles(null, ["Big Buck Bunny"], movie, signal(), { request })).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(await findAddonFiles("tt1254207", ["Big Buck Bunny"], movie, signal(), { request })).toEqual([]);
    expect(await findAddonFiles("tt1254207", ["Big Buck Bunny"], movie, signal(), { request })).toEqual([]);
    expect(request).toHaveBeenCalledOnce();
  });
});
