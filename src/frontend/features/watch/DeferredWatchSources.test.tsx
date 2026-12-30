import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentWatchSources, FetchContentSourcesResult, SourceSearchEvent, WatchSourceLink } from "@/shared/types/watchSources";
import DeferredWatchSources from "./DeferredWatchSources";
import { resetCheckBudgetForTests } from "@/frontend/features/watch/useWorkingWatchLinks";

const mocks = vi.hoisted(() => ({ read: vi.fn(), search: vi.fn(), check: vi.fn(), resolve: vi.fn() }));
vi.mock("@/frontend/api", () => ({ getHostHealth: async () => ({}), getWatchSources: mocks.read, searchWatchLinks: mocks.search, checkWatchLinks: mocks.check, resolveWatchLink: mocks.resolve }));
vi.mock("@/frontend/features/player/probePlayback", () => ({ probePlayback: async (files: unknown[]) => files }));
vi.mock("@/frontend/features/player/VideoJsWatchPlayer", () => ({
  default: ({ sources, onFailure, onEnded, positionRef }: { sources: { url: string }[]; onFailure: (url: string) => void; onEnded?: () => void;
    positionRef: { current: { time: number } | null } }) =>
    <div data-testid="videojs-player" data-start={positionRef.current?.time ?? 0}>{sources[0].url}
      <button onClick={() => onFailure(sources[0].url)}>Simulate playback error</button>
      <button onClick={() => onEnded?.()}>Simulate end</button></div>,
}));
let client: QueryClient;
const content: ContentWatchSources = { contentId: 42, contentType: "movie", sources: [] };
const result: FetchContentSourcesResult = { status: "not_found", content, importedPages: 0, errors: 0 };
const link: WatchSourceLink = { id: "watch", kind: "watch", label: "HDStream", scope: "movie", url: "https://hdstream4u.com/file/abcdefgh1234", host: "hdstream4u.com",
  verification: "unverified", quality: "1080p", resolution: 1080, codec: "H.264", bitDepth: 8, size: null, formats: [], languages: [], season: null, episode: null, episodeEnd: null };
const populated: ContentWatchSources = { ...content, sources: [{ provider: "hdhub", title: "Example", checkedAt: null, sourcePage: "https://source.example/title/", links: [link,
  { ...link, id: "download", kind: "download", label: "File", url: "https://hubcdn.club/file/example", host: "hubcdn.club" }] }] };

beforeEach(() => {
  resetCheckBudgetForTests();
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.check.mockImplementation(async (_identity, ids) => ids.map((id: string) => ({ linkId: id, url: populated.sources[0].links.find((item) => item.id === id)?.url,
    available: true, checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(),
    downloads: id === "download" ? [{ url: "https://file.example/video.mkv", filename: "Example.720p.mkv", sizeBytes: 1234, contentType: "video/x-matroska", checkedAt: new Date().toISOString(), expiresAt: null }] : [] })));
  mocks.read.mockResolvedValue(content);
  mocks.search.mockResolvedValue(result);
});
afterEach(() => { cleanup(); client.clear(); });
const view = (id = 42) => <QueryClientProvider client={client}><DeferredWatchSources contentId={id} contentType="movie" title="Example" /></QueryClientProvider>;
async function open() {
  fireEvent.click(screen.getByRole("button", { name: "Watch movie" }));
  await screen.findByRole("tab", { name: /Watch/ });
}
const showTab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });

describe("watch source popup", () => {
  it("uses a bottom sheet on phones and keeps the scrollable player area out of drag gestures", async () => {
    vi.stubGlobal("innerWidth", 390);
    try {
      render(view());
      await open();
      const dialog = screen.getByRole("dialog", { name: "Example" });
      expect(dialog).toHaveAttribute("data-vaul-drawer-direction", "bottom");
      expect(screen.getByRole("tab", { name: /Watch/ }).closest("[data-vaul-no-drag]")).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    } finally { vi.unstubAllGlobals(); }
  });
  it("does no work before opening, searches automatically, reuses recent results and resets on title navigation", async () => {
    const rendered = render(view());
    expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.search).not.toHaveBeenCalled(); expect(mocks.check).not.toHaveBeenCalled();
    await open();
    await waitFor(() => expect(mocks.search).toHaveBeenCalledOnce());
    expect(screen.getByRole("dialog", { name: "Example" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await open();
    expect(mocks.search).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    rendered.rerender(view(43));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.search).toHaveBeenCalledOnce();
  });
  it("shows progressive rows before search completes and prevents an old read overwriting them", async () => {
    let oldResolve!: (value: ContentWatchSources) => void;
    let emit!: (event: SourceSearchEvent) => void;
    let finish!: (value: FetchContentSourcesResult) => void;
    mocks.read.mockReturnValue(new Promise((resolve) => { oldResolve = resolve; }));
    mocks.search.mockImplementation((_identity, callback) => { emit = callback; return new Promise((resolve) => { finish = resolve; }); });
    render(view()); await open();
    await waitFor(() => expect(mocks.search).toHaveBeenCalledOnce());
    act(() => emit({ type: "content", content: populated }));
    expect(screen.getByRole("tab", { name: /Watch/ })).toHaveAttribute("aria-selected", "true");

    await waitFor(() => expect(mocks.check).toHaveBeenCalled());
    expect(screen.queryByText("Unavailable in-app")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Play Server/ })).not.toBeInTheDocument();
    expect(document.querySelector("video")).toBeNull();
    expect(screen.getByRole("button", { name: "Search again" })).toBeDisabled();
    expect((mocks.read.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
    await act(async () => oldResolve(content));

    showTab(/Download/);
    expect(await screen.findByRole("button", { name: /Get link/ })).toBeInTheDocument();

    await act(async () => finish({ ...result, content: populated, status: "imported" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Search again" })).toBeEnabled());
  });
  it("shows catalog progress and stops without reporting a search failure", async () => {
    let notify!: (event: SourceSearchEvent) => void;
    mocks.search.mockImplementation((_identity, emit) => { notify = emit; return new Promise(() => {}); });
    render(view()); await open();
    act(() => notify({ type: "progress", completed: 3, total: 8, message: "Searching catalogs…" }));
    expect(screen.getByRole("progressbar", { name: "Searching catalogs" })).toHaveAttribute("aria-valuenow", "3");
    fireEvent.click(screen.getByRole("button", { name: "Stop search" }));
    expect(await screen.findByText(/Search stopped/)).toBeInTheDocument();
    expect(mocks.search.mock.calls[0][2].aborted).toBe(true);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("opens Video.js on demand for a verified stream and closes it when leaving Watch", async () => {
    mocks.read.mockResolvedValue(populated);
    mocks.check.mockResolvedValue([{ linkId: link.id, url: link.url, available: true, playable: true,
      checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [] }]);
    const url = "https://media.example/verified.m3u8";
    mocks.resolve.mockResolvedValue([{ url, format: "hls", label: "1080p" }]);
    render(view(420));
    await open();
    showTab(/Watch/);
    const play = await screen.findByRole("button", { name: /Play Server \d+ here · 1080p/ });
    expect(mocks.resolve).toHaveBeenCalledOnce();
    fireEvent.click(play);
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent(url);
    expect(mocks.resolve).toHaveBeenCalledWith({ contentId: 420, contentType: "movie" }, link.id, expect.any(AbortSignal), true);
    showTab(/Download/);
    expect(screen.queryByTestId("videojs-player")).not.toBeInTheDocument();
  });

  it("lists each quality and starts the selected server without a default play action", async () => {
    const lower = { ...link, id: "lower", quality: "720p", resolution: 720, url: "https://hdstream4u.com/file/abcdefgh2345" };
    mocks.read.mockResolvedValue({ ...populated, sources: [{ ...populated.sources[0], links: [lower, link] }] });
    const checks = [lower, link].map((item) => ({
      linkId: item.id, url: item.url, available: true, playable: true,
      playbackSources: [{ url: `https://media.example/${item.quality}.m3u8`, format: "hls", label: item.quality }],
      checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [],
    }));
    mocks.check.mockResolvedValue(checks);
    render(view(430));
    await open();
    const servers = screen.getByRole("list", { name: "Watch servers" });
    const highQuality = await within(servers).findByRole("button", { name: "Play Server 1 here · 1080p" });
    const lowQuality = within(servers).getByRole("button", { name: "Play Server 2 here · 720p" });
    expect(within(servers).queryByText("Server 3")).not.toBeInTheDocument();
    expect(within(servers).queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Play best/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("videojs-player")).not.toBeInTheDocument();
    fireEvent.click(lowQuality);
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent("/720p.m3u8");
    fireEvent.click(highQuality);
    expect(await screen.findByText(/1080p\.m3u8/)).toBeInTheDocument();
    expect(mocks.resolve).not.toHaveBeenCalled();
  });

  it("lays the popup out for a TV remote and starts focus on the Watch tab", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 Chrome/94.0 TV Safari/537.36");
    mocks.read.mockResolvedValue(populated);
    mocks.check.mockResolvedValue([{ linkId: link.id, url: link.url, available: true, playable: true,
      checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [] }]);
    render(view(431));
    await open();
    expect(screen.getByRole("dialog")).toHaveAttribute("data-tv");
    expect(screen.getByRole("tab", { name: /Watch/ })).toHaveFocus();
    // Moving across tabs with the remote does not switch them (and close a player) until OK.
    const download = screen.getByRole("tab", { name: /Download/ });
    fireEvent.keyDown(screen.getByRole("tab", { name: /Watch/ }), { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /Watch/ })).toHaveAttribute("aria-selected", "true");
    expect(download).toHaveAttribute("aria-selected", "false");
    vi.restoreAllMocks();
  });

  it("offers a verified AVC/AAC Matroska file for the selected episode only", async () => {
    const file = { url: "https://media.example/episode", filename: "Example.S01E02.1080p.AAC.x264.mkv",
      contentType: "video/x-matroska", sizeBytes: 1234, checkedAt: new Date().toISOString(), expiresAt: null };
    client.setQueryData(["directory-files", "tv", 421, "1", "2"], [
      { ...file, url: "https://media.example/unsupported", filename: "Example.S01E02.720p.DTS.x265.mkv" }, file,
    ]);
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={421} title="Example" contentType="tv"
      season={1} episode={2} seasonGuide={[{ season_number: 1, episode_count: 3 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch series" }));
    await screen.findByRole("tab", { name: /Watch/ });
    showTab(/Watch/);
    fireEvent.click(await screen.findByRole("button", { name: /Play Server 1 here/ }));
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent(file.url);
  });

  it("refreshes once, then falls back to another verified link for the same episode", async () => {
    const first = { ...link, id: "first", scope: "episode" as const, season: 1, episode: 1 };
    const second = { ...first, id: "second", url: "https://hdstream4u.com/file/abcdefgh2345" };
    const neighbor = { ...first, id: "neighbor", episode: 2, url: "https://hdstream4u.com/file/abcdefgh3456" };
    mocks.read.mockResolvedValue({ contentId: 421, contentType: "tv", sources: [{ ...populated.sources[0], links: [first, neighbor, second] }] });
    mocks.check.mockResolvedValue([first, neighbor, second].map(({ id, url }) => ({
      linkId: id, url, available: true, playable: true, checkedAt: new Date().toISOString(),
      validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [],
    })));
    const initial = "https://media.example/initial.m3u8";
    const refreshed = "https://media.example/refreshed.m3u8";
    const fallback = "https://media.example/fallback.m3u8";
    mocks.resolve.mockImplementation(async (_, id) => [{
      url: id === "first" ? (mocks.resolve.mock.calls.filter((call) => call[1] === id).length === 1 ? initial : refreshed) :
        id === "second" ? fallback : "https://media.example/neighbor.m3u8", format: "hls", label: "1080p",
    }]);
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={421} title="Example" contentType="tv" /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch series" }));
    await screen.findByRole("tab", { name: /Watch/ });
    showTab(/Watch/);
    const buttons = await screen.findAllByRole("button", { name: /Play Server \d+ here · 1080p/ });
    fireEvent.click(buttons[0]);
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent(initial);
    fireEvent.click(screen.getByRole("button", { name: "Simulate playback error" }));
    expect(await screen.findByText(refreshed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Simulate playback error" }));
    expect(await screen.findByText(fallback)).toBeInTheDocument();
    expect(screen.getByText(/switched to another verified source/)).toBeInTheDocument();
    expect(mocks.resolve.mock.calls.filter((call) => call[1] === "first")).toHaveLength(2);
  });

  it("keeps a checked quality available when the selected server cannot refresh", async () => {
    const first = "https://media.example/1080.m3u8";
    const other = "https://media.example/720.m3u8";
    const movie = { ...populated, contentId: 424, sources: [{ ...populated.sources[0], links: [link] }] };
    mocks.read.mockResolvedValue(movie);
    mocks.search.mockResolvedValue({ ...result, status: "imported", content: movie });
    mocks.check.mockResolvedValue([{
      linkId: link.id, url: link.url, available: true, playable: true, checkedAt: new Date().toISOString(),
      validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [],
      playbackSources: [
        { url: first, format: "hls", label: "1080p" },
        { url: other, format: "hls", label: "720p" },
      ],
    }]);
    mocks.resolve.mockRejectedValueOnce(new Error("Provider unavailable"));
    render(view(movie.contentId));
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /Play Server \d+ here · 1080p/ }));
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent(first);
    fireEvent.click(screen.getByRole("button", { name: "Simulate playback error" }));
    expect(await screen.findByText(other)).toBeInTheDocument();
    expect(mocks.resolve).toHaveBeenCalledOnce();
  });

  it("searches and verifies the next episode only when requested", async () => {
    const ep1 = { ...link, id: "ep1", scope: "episode" as const, season: 1, episode: 1 };
    const ep2 = { ...ep1, id: "ep2", episode: 2, url: "https://hdstream4u.com/file/abcdefgh3456" };
    mocks.read.mockResolvedValue({ contentId: 422, contentType: "tv", sources: [{ ...populated.sources[0], links: [ep1, ep2] }] });
    mocks.search.mockResolvedValue({ ...result, content: { contentId: 422, contentType: "tv", sources: [{ ...populated.sources[0], links: [ep1, ep2] }] } });
    mocks.check.mockImplementation(async (_identity, ids: string[]) => ids.map((id) => ({ linkId: id, url: [ep1, ep2].find((item) => item.id === id)!.url,
      available: true, playable: true, checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [] })));
    mocks.resolve.mockImplementation(async (_identity, id: string) => [{ url: `https://media.example/${id}.m3u8`, format: "hls", label: "1080p" }]);
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={422} title="Example" contentType="tv" variant="episode"
      season={1} episode={1} seasonGuide={[{ season_number: 1, episode_count: 2 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    fireEvent.click(await screen.findByRole("button", { name: /Play Server \d+ here · 1080p/ }));
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent("ep1.m3u8");
    expect(mocks.search.mock.calls.some(([input]) => input.episode === 2)).toBe(false);
    expect(mocks.check.mock.calls.some((call) => call[1].includes("ep2"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Next episode · S1 E2/ }));
    await waitFor(() => expect(mocks.search.mock.calls.some(([input]) => input.episode === 2)).toBe(true));
    expect(await screen.findByText("ep2.m3u8", { exact: false })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Episode" })).getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
  });

  it("resumes where this device left off and counts down to the next episode at the end", async () => {
    localStorage.setItem("mr:watch-progress:tv:423:episode:1:1", JSON.stringify({ time: 1384, duration: 3000, updatedAt: Date.now() }));
    const ep1 = { ...link, id: "ep1", scope: "episode" as const, season: 1, episode: 1 };
    const ep2 = { ...ep1, id: "ep2", episode: 2, url: "https://hdstream4u.com/file/abcdefgh3456" };
    const saved = { contentId: 423, contentType: "tv" as const, sources: [{ ...populated.sources[0], links: [ep1, ep2] }] };
    mocks.read.mockResolvedValue(saved);
    mocks.search.mockResolvedValue({ ...result, content: saved });
    mocks.check.mockImplementation(async (_identity, ids: string[]) => ids.map((id) => ({ linkId: id, url: [ep1, ep2].find((item) => item.id === id)!.url,
      available: true, playable: true, checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 120_000).toISOString(), downloads: [] })));
    mocks.resolve.mockImplementation(async (_identity, id: string) => [{ url: `https://media.example/${id}.m3u8`, format: "hls", label: "1080p" }]);
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={423} title="Example" contentType="tv" variant="episode"
      season={1} episode={1} seasonGuide={[{ season_number: 1, episode_count: 2 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    fireEvent.click(await screen.findByRole("button", { name: /Play Server \d+ here · 1080p/ }));
    expect(await screen.findByTestId("videojs-player")).toHaveAttribute("data-start", "1384");
    expect(screen.getByText("23:04")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(await screen.findByTestId("videojs-player")).toHaveAttribute("data-start", "0");
    fireEvent.click(screen.getByRole("button", { name: "Simulate end" }));
    expect(screen.getByText(/Up next:/)).toHaveTextContent("Up next: S1 E2 in 10s");
    fireEvent.click(screen.getByRole("button", { name: "Play now" }));
    expect(await screen.findByText("ep2.m3u8", { exact: false })).toBeInTheDocument();
    localStorage.clear();
  });

  it("selects the first regular episode while catalog requests are pending", async () => {
    mocks.read.mockReturnValue(new Promise(() => {}));
    mocks.search.mockReturnValue(new Promise(() => {}));
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={42009} title="Black Mirror" contentType="tv"
      seasonGuide={[{ season_number: 0, episode_count: 1 }, { season_number: 1, episode_count: 3 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch series" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledWith(
      { contentId: 42009, contentType: "tv", season: 1, episode: 1 }, expect.any(Function), expect.any(AbortSignal), false,
    ));
    expect(within(screen.getByRole("group", { name: "Episode" })).getByRole("button", { name: "1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("vidrock.net").closest("details")).not.toHaveAttribute("open");
  });

  it("shows ad-opening servers as unavailable and keeps Watch inside the app", async () => {
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={42009} title="Black Mirror" contentType="tv"
      variant="episode" season={1} episode={1} seasonGuide={[{ season_number: 1, episode_count: 3 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    const menu = await screen.findByText("Other links");
    expect(menu.closest("details")).not.toHaveAttribute("open");
    expect(screen.queryByRole("button", { name: /Play Server/ })).not.toBeInTheDocument();
    fireEvent.click(menu);
    expect(screen.getByRole("link", { name: /vaplayer.ru/ })).toHaveTextContent("Ad-supported");
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("opens Watch on the requested episode and lists episodes before any files are found", async () => {
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={42009} title="Black Mirror" contentType="tv"
      variant="episode" season={1} episode={1} seasonGuide={[{ season_number: 1, episode_count: 3 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    expect(await screen.findByRole("tab", { name: /Watch/ })).toHaveAttribute("aria-selected", "true");
    // Visible episode chips, not a native dropdown.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Black Mirror embedded player")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Other links"));
    const frame = screen.getByRole("link", { name: "cinesrc.st" });
    expect(frame).toHaveAttribute("href", "https://cinesrc.st/embed/tv/42009?s=1&e=1&autonext=false");
    expect(frame).toHaveAttribute("rel", "noopener noreferrer");
    fireEvent.click(within(screen.getByRole("group", { name: "Episode" })).getByRole("button", { name: "3" }));
    expect(frame).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.search).toHaveBeenLastCalledWith(
      { contentId: 42009, contentType: "tv", season: 1, episode: 3 }, expect.any(Function), expect.any(AbortSignal), false,
    ));
    fireEvent.click(screen.getByText("Other links"));
    expect(screen.getByRole("link", { name: "cinesrc.st" })).toHaveAttribute("href", "https://cinesrc.st/embed/tv/42009?s=1&e=3&autonext=false");
    showTab(/Download/);
    expect(screen.queryByTitle("Black Mirror embedded player")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Watch servers" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Check external download options"));
    expect(screen.getByRole("link", { name: /Open download page/ })).toHaveAttribute("href", "https://rivestream.pro/download?type=tv&id=42009&season=1&episode=3");
    expect(screen.getByRole("link", { name: /conversion options/ })).toHaveAttribute("href", "https://vidvault.to/tv/42009/1/3");
    expect(screen.getByRole("link", { name: /Browse season 1 files/ })).toHaveAttribute("href", "https://a.111477.xyz/tvs/Black%20Mirror/Season%201/");
  });

  it("aborts search on close and retries failures without losing saved links", async () => {
    mocks.read.mockResolvedValue(populated);
    mocks.search.mockRejectedValueOnce(new Error("Provider offline"));
    render(view()); await open();
    expect(await screen.findByText("Couldn’t finish the search. Give it another go.")).toBeInTheDocument();
    showTab(/Download/);
    expect(await screen.findByText("1080p", { exact: true })).toBeInTheDocument();
    mocks.search.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Search again" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(2));
    // The first open may use a recent search; "Search again" always crawls fresh.
    expect(mocks.search.mock.calls[0][3]).toBe(false); expect(mocks.search.mock.calls[1][3]).toBe(true);
    const signal = mocks.search.mock.calls[1][2] as AbortSignal;
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(signal.aborted).toBe(true);
  });
});
