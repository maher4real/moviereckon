import { afterEach, expect, it, vi } from "vitest";
import { action, changeSettings, defaults, readManifest } from "./settings";
import { nuvioAdapters } from "./nuvio";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const url = "https://raw.githubusercontent.com/example/providers/main/manifest.json";

it("rejects arbitrary origins, credentials, query tokens and redirects", async () => {
  for (const invalid of ["http://localhost/manifest.json", url + "?token=x", url.replace("githubusercontent.com", "githubusercontent.com.example"),
    url.replace("raw.", "user@raw."), url.replace("main", "..")]) {
    expect(action.safeParse({ op: "add", url: invalid }).success).toBe(false);
  }
  const request = vi.fn(async () => new Response(null, { status: 302 }));
  vi.stubGlobal("fetch", request);
  await expect(readManifest(url)).rejects.toThrow();
  expect(request).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "error" }));
});

it("imports compatible metadata only, keeps the last good snapshot and supports disabling it", async () => {
  vi.stubEnv("WATCH_NUVIO_REPOS", "");
  const state = defaults();
  vi.stubGlobal("fetch", async () => Response.json({ scrapers: [
    { id: "moviesmod", enabled: true, supportedTypes: ["movie"], filename: "remote.js" },
    { id: "unknown", enabled: true, supportedTypes: ["tv"] },
  ] }));
  const added = await changeSettings(state, { op: "add", url });
  expect(nuvioAdapters("movie", undefined, added)).toEqual(new Set(["moviesmod"]));
  expect(nuvioAdapters("movie", "yoru", added).size).toBe(0);
  expect(nuvioAdapters("tv", undefined, added).size).toBe(0);
  expect(JSON.stringify(added)).not.toContain("remote.js");
  vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
  const refreshed = await changeSettings(added, { op: "refresh" });
  expect(refreshed.repos.at(-1)?.stale).toBe(true);
  expect(nuvioAdapters("movie", undefined, refreshed).size).toBe(1);
  const disabled = await changeSettings(refreshed, { op: "toggle", name: url, enabled: false });
  expect(nuvioAdapters("movie", undefined, disabled).size).toBe(0);
});
