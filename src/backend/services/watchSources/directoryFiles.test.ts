import { describe, expect, it, vi } from "vitest";
import { findDirectoryFiles } from "./directoryFiles";

const selection = { scope: "episode" as const, season: 1, episode: 1, codec: null, resolution: null };
const folder = "/tvs/Black%20Mirror/Season%201/";
const filename = "Black.Mirror.S01E01.1080p.mkv";
const media = new Uint8Array(32);
media.set([0x1a, 0x45, 0xdf, 0xa3]);
const partial = (bytes: Uint8Array) => new Response(Uint8Array.from(bytes), { status: 206,
  headers: { "content-type": "application/octet-stream", "content-range": "bytes 0-31/200000" } });
const document = async () => ({
  html: `<a href="${folder}${filename}">Correct</a>
    <a href="${folder}Black.Mirror.S01E02.mp4">Other episode</a>
    <a href="${folder}Black.Mirror.S01E01-E02.mp4">Episode pack</a>
    <a href="https://invalid.example${folder}${filename}">Other host</a>`,
  lastModified: null, etag: null,
});

describe("public directory scraper", () => {
  it("checks the exact episode and verifies its container through the known redirect", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, { status: 307, headers: { location: "https://p.111477.xyz/public-file" } }),
    ).mockResolvedValueOnce(partial(media));
    const files = await findDirectoryFiles(["Black Mirror"], selection, new AbortController().signal, { document, request });
    expect(files).toMatchObject([{ filename, sizeBytes: 200000, contentType: "video/x-matroska" }]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][1]?.headers).toEqual({ Range: "bytes=0-31" });
  });

  it("rejects non-video responses and redirects outside the known file origin", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(partial(new Uint8Array(32)));
    expect(await findDirectoryFiles(["Black Mirror"], selection, new AbortController().signal, { document, request })).toEqual([]);
    request.mockReset().mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "https://invalid.example/a" } }));
    expect(await findDirectoryFiles(["Black Mirror"], selection, new AbortController().signal, { document, request })).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("matches movie links with escaped parentheses and rejects remakes", async () => {
    const listing = async () => ({ etag: null, lastModified: null, html:
      '<a href="/movies/Example%20%282008%29/Example.2008.720p.mkv">Match</a><a href="/movies/Example%20%282008%29/Example.2020.720p.mkv">Remake</a>' });
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(partial(media));
    const files = await findDirectoryFiles(["Example"], { ...selection, scope: "movie", releaseYear: 2008 },
      new AbortController().signal, { document: listing, request });
    expect(files.map((file) => file.filename)).toEqual(["Example.2008.720p.mkv"]);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
