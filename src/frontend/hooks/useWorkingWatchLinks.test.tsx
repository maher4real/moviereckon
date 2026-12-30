import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchLinkCheck, WatchSourceLink } from "@/shared/types/watchSources";
const mocks = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("@/frontend/lib/mongodbClient", () => ({ checkWatchLinks: mocks.check }));
import { hostScore, resetCheckBudgetForTests, useWorkingWatchLinks } from "./useWorkingWatchLinks";
const base: WatchSourceLink = { id: "ep1", label: "720p", url: "https://hubcdn.club/file/episode1", host: "hubcdn.club", kind: "download",
  verification: "unverified", quality: "720p", resolution: 720, codec: "H.264", bitDepth: null, size: null,
  formats: [], languages: [], scope: "episode", season: 1, episode: 1, episodeEnd: null };
let id = 1000;
beforeEach(() => { vi.resetAllMocks(); resetCheckBudgetForTests(); id++; });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const identity = () => ({ contentId: id, contentType: "tv" as const });
const result = (link = base, available = true, seconds = 120): WatchLinkCheck => ({ linkId: link.id, url: link.url, available, downloads: [],
  checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + seconds * 1000).toISOString() });

describe("working-only source lists", () => {
  it("keeps pending and failed sources hidden while revealing independent successful checks", async () => {
    let finish!: (checks: WatchLinkCheck[]) => void;
    mocks.check.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const failed = { ...base, id: "failed", url: "https://hubcdn.club/file/failed" };
    const external = { ...base, id: "external", url: "https://ads.example/page" };
    const { result: hook } = renderHook(() => useWorkingWatchLinks([base, failed, external], identity()));
    expect(hook.current.confirmed).toEqual([]); expect(hook.current.isChecking).toBe(true);
    expect(mocks.check.mock.calls[0][1]).toEqual([base.id, failed.id]);
    await act(async () => finish([result(), result(failed, false)]));
    expect(hook.current.confirmed.map((item) => item.link.id)).toEqual([base.id]);
    expect(hook.current.isChecking).toBe(false);
  });
  it("shows each working link as its own check streams in, before the slowest host in the batch answers", async () => {
    let finish!: (checks: WatchLinkCheck[]) => void;
    let stream!: (check: WatchLinkCheck) => void;
    mocks.check.mockImplementation((_identity, _ids, _signal, _force, onCheck: (check: WatchLinkCheck) => void) => {
      stream = onCheck; return new Promise((resolve) => { finish = resolve; });
    });
    const second = { ...base, id: "second", resolution: 1080, quality: "1080p", url: "https://hubcdn.club/file/second" };
    const slow = { ...base, id: "slow", url: "https://hubcdn.club/file/slow" };
    const { result: hook } = renderHook(() => useWorkingWatchLinks([base, second, slow], identity()));
    await act(async () => stream(result(base)));
    expect(hook.current.confirmed.map((item) => item.link.id)).toEqual([base.id]);
    expect(hook.current.checkedCount).toBe(1);
    // A better link verified later is appended, not inserted above what is already shown.
    await act(async () => stream(result(second)));
    expect(hook.current.confirmed.map((item) => item.link.id)).toEqual([base.id, second.id]);
    expect(hook.current.isChecking).toBe(true);
    await act(async () => finish([result(base), result(second)]));
    expect(hook.current.confirmed.map((item) => item.link.id)).toEqual([base.id, second.id]);
    expect(hook.current.checkedCount).toBe(3);
    expect(hook.current.isChecking).toBe(false);
  });
  it("checks the open tab's kind of link first", () => {
    const pack = { ...base, id: "pack", scope: "season" as const, episode: null, resolution: 2160, quality: "2160p", url: "https://hubcdn.club/file/pack" };
    const player = { ...base, id: "player", kind: "watch" as const, host: "hdstream4u.com", resolution: 480, quality: "480p", url: "https://hdstream4u.com/file/abcdefghijkl" };
    const files = Array.from({ length: 4 }, (_, i) => ({ ...base, id: `file${i}`, url: `https://hubcdn.club/file/file${i}` }));
    mocks.check.mockReturnValue(new Promise(() => {}));
    renderHook(() => useWorkingWatchLinks([pack, ...files, player], identity(), false, undefined, "watch"));
    // A low-quality in-app player beats a 4K season pack on the Watch tab.
    expect(mocks.check.mock.calls[0][1][0]).toBe("player");
    expect(mocks.check.mock.calls.flatMap((call) => call[1]).at(-1)).toBe("pack");
    cleanup(); mocks.check.mockClear(); resetCheckBudgetForTests(); id++;
    renderHook(() => useWorkingWatchLinks([player, ...files, pack], identity(), false, undefined, "download"));
    expect(mocks.check.mock.calls.flatMap((call) => call[1]).at(-1)).toBe("player");
  });
  it("tries a second player in the first batch when one host supplies many links", () => {
    const first = Array.from({ length: 5 }, (_, i) => ({ ...base, id: `first${i}`, url: `https://hubcdn.club/file/first${i}` }));
    const alternate = { ...base, id: "alternate", host: "hdstream4u.com", kind: "watch" as const,
      url: "https://hdstream4u.com/file/abcdefghijkl" };
    mocks.check.mockReturnValue(new Promise(() => {}));
    renderHook(() => useWorkingWatchLinks([...first, alternate], identity()));
    expect(mocks.check.mock.calls[0][1]).toEqual(["first0", "alternate", "first1", "first2"]);
  });
  it("checks batches in parallel and continues past a failed batch", async () => {
    vi.useFakeTimers();
    const links = Array.from({ length: 12 }, (_, index) => ({ ...base, id: `mirror${index}`, url: `https://hubcdn.club/file/mirror${index}` }));
    const batchResult = async (_identity: unknown, ids: string[]) => ids.map((id) => result(links.find((link) => link.id === id)!));
    mocks.check.mockImplementationOnce(batchResult).mockRejectedValueOnce(new Error("Temporary failure")).mockImplementation(batchResult);
    const hook = renderHook(() => useWorkingWatchLinks(links, identity()));
    // Batches run in parallel rather than waiting on a fixed delay between them.
    expect(mocks.check).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(mocks.check.mock.calls.flatMap((call) => call[1])).toEqual(links.map((link) => link.id));
    expect(hook.result.current.confirmed).toHaveLength(8); expect(hook.result.current.isChecking).toBe(false);
  });
  it("checks the highest quality links first, still spreading hosts within a quality", () => {
    const sd = { ...base, id: "sd", resolution: 480, quality: "480p", url: "https://hubcdn.club/file/sd" };
    const hd = Array.from({ length: 3 }, (_, i) => ({ ...base, id: `hd${i}`, url: `https://hubcdn.club/file/hd${i}` }));
    const uhd = { ...base, id: "uhd", resolution: 2160, quality: "2160p", url: "https://hubcdn.club/file/uhd" };
    const other = { ...base, id: "other", host: "hdstream4u.com", kind: "watch" as const, url: "https://hdstream4u.com/file/abcdefghijkl" };
    mocks.check.mockReturnValue(new Promise(() => {}));
    renderHook(() => useWorkingWatchLinks([sd, ...hd, uhd, other], identity()));
    expect(mocks.check.mock.calls[0][1]).toEqual(["uhd", "hd0", "other", "hd1"]);
    expect(mocks.check.mock.calls[1][1]).toEqual(["hd2", "sd"]);
  });
  it("checks hosts that keep failing last and prefers working hosts within a quality", () => {
    const dead = { ...base, id: "dead", resolution: 1080, quality: "1080p", host: "dead.example", url: "https://hubcdn.club/file/dead" };
    const good = { ...base, id: "good", host: "hdstream4u.com", kind: "watch" as const, url: "https://hdstream4u.com/file/abcdefghijkl" };
    mocks.check.mockReturnValue(new Promise(() => {}));
    renderHook(() => useWorkingWatchLinks([dead, base, good], identity(), false,
      { "dead.example": { ok: 0, fail: 9 }, "hdstream4u.com": { ok: 8, fail: 1 }, "hubcdn.club": { ok: 1, fail: 3 } }));
    expect(mocks.check.mock.calls[0][1]).toEqual(["good", base.id, "dead"]);
    expect(hostScore({ "a.example": { ok: 0, fail: 5 } }, "a.example").failing).toBe(false);
    expect(hostScore(undefined, "new.example").rate).toBe(0.5);
  });
  it("keeps in-flight checks when search adds more links instead of repeating them", async () => {
    let finish!: (checks: WatchLinkCheck[]) => void;
    mocks.check.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValue([]);
    const added = { ...base, id: "added", url: "https://hubcdn.club/file/added" };
    const hook = renderHook(({ links }) => useWorkingWatchLinks(links, identity()), { initialProps: { links: [base] } });
    const signal = mocks.check.mock.calls[0][2] as AbortSignal;
    hook.rerender({ links: [base, added] });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(signal.aborted).toBe(false);
    expect(mocks.check.mock.calls.map((call) => call[1])).toEqual([[base.id], [added.id]]);
    await act(async () => finish([result()]));
    expect(hook.result.current.confirmed.map((item) => item.link.id)).toEqual([base.id]);
  });
  it("reuses fresh checks but never reuses another title or changed destination", async () => {
    mocks.check.mockResolvedValue([result()]);
    const first = renderHook(() => useWorkingWatchLinks([base], identity()));
    await waitFor(() => expect(first.result.current.confirmed).toHaveLength(1)); first.unmount();
    const next = renderHook(({ link, contentId }) => useWorkingWatchLinks([link], { contentId, contentType: "tv" }), { initialProps: { link: base, contentId: id } });
    await waitFor(() => expect(next.result.current.confirmed).toHaveLength(1));
    expect(mocks.check).toHaveBeenCalledOnce();
    mocks.check.mockReturnValue(new Promise(() => {}));
    next.rerender({ link: base, contentId: id + 100 }); expect(next.result.current.confirmed).toEqual([]);
    next.rerender({ link: { ...base, url: "https://hubcdn.club/file/changed" }, contentId: id }); expect(next.result.current.confirmed).toEqual([]);
  });
  it("aborts stale episode checks and ignores late results", async () => {
    let finish!: (checks: WatchLinkCheck[]) => void;
    mocks.check.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValue([]);
    const next = { ...base, id: "ep2", episode: 2, url: "https://hubcdn.club/file/episode2" };
    const hook = renderHook(({ link }) => useWorkingWatchLinks([link], identity()), { initialProps: { link: base } });
    const signal = mocks.check.mock.calls[0][2] as AbortSignal;
    hook.rerender({ link: next });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); expect(signal.aborted).toBe(true);
    await act(async () => finish([result()])); expect(hook.result.current.confirmed).toEqual([]);
  });
  it("removes expired checks while a new validation is pending", async () => {
    vi.useFakeTimers(); mocks.check.mockResolvedValueOnce([result(base, true, 2)]).mockReturnValue(new Promise(() => {}));
    const hook = renderHook(() => useWorkingWatchLinks([base], identity()));
    await act(async () => { await Promise.resolve(); }); expect(hook.result.current.confirmed).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(hook.result.current.confirmed).toEqual([]); expect(mocks.check).toHaveBeenCalledTimes(2);
  });
  it("bounds idle retries and allows explicit refresh after expiry", async () => {
    vi.useFakeTimers();
    mocks.check.mockImplementation(async () => [result(base, true, 2)]);
    const hook = renderHook(() => useWorkingWatchLinks([base], identity()));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.check).toHaveBeenCalledTimes(2);
    expect(hook.result.current.confirmed).toEqual([]);
    await act(async () => hook.result.current.refresh());
    expect(mocks.check).toHaveBeenCalledTimes(3);
  });
  it("does not poll failed links while a panel sits idle", async () => {
    vi.useFakeTimers();
    mocks.check.mockImplementation(async () => [result(base, false, 2)]);
    renderHook(() => useWorkingWatchLinks([base], identity()));
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.check).toHaveBeenCalledOnce();
  });
  it("waits for a hidden tab to become visible before checking links", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      mocks.check.mockResolvedValue([result()]);
      const hook = renderHook(() => useWorkingWatchLinks([base], identity()));
      expect(mocks.check).not.toHaveBeenCalled();
      hidden.mockReturnValue(false);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      await waitFor(() => expect(hook.result.current.confirmed).toHaveLength(1));
    } finally { hidden.mockRestore(); }
  });
  it("hides newly failed actions and never treats an endpoint error as success", async () => {
    mocks.check.mockResolvedValueOnce([result()]);
    const hook = renderHook(() => useWorkingWatchLinks([base], identity()));
    await waitFor(() => expect(hook.result.current.confirmed).toHaveLength(1));
    act(() => hook.result.current.reject(base)); expect(hook.result.current.confirmed).toEqual([]);
    mocks.check.mockRejectedValue(new Error("503")); act(() => hook.result.current.refresh());
    await waitFor(() => expect(hook.result.current.isError).toBe(true)); expect(hook.result.current.confirmed).toEqual([]);
    expect(mocks.check.mock.calls.at(-1)![3]).toBe(true);
  });
});
