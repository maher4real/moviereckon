import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentWatchSources, FetchContentSourcesResult, SourceSearchEvent, WatchSourceLink } from "@/shared/types/watchSources";
import DeferredWatchSources from "./DeferredWatchSources";

const mocks = vi.hoisted(() => ({ read: vi.fn(), search: vi.fn(), check: vi.fn(), resolve: vi.fn() }));
vi.mock("@/frontend/lib/mongodbClient", () => ({ getWatchSources: mocks.read, searchWatchLinks: mocks.search, checkWatchLinks: mocks.check, resolveWatchLink: mocks.resolve }));
vi.mock("./VideoJsWatchPlayer", () => ({
  default: ({ sources }: { sources: { url: string }[] }) => <div data-testid="videojs-player">{sources[0].url}</div>,
}));
let client: QueryClient;
const content: ContentWatchSources = { contentId: 42, contentType: "movie", sources: [] };
const result: FetchContentSourcesResult = { status: "not_found", content, importedPages: 0, errors: 0 };
const link: WatchSourceLink = { id: "watch", kind: "watch", label: "HDStream", scope: "movie", url: "https://hdstream4u.com/file/abcdefgh1234", host: "hdstream4u.com",
  verification: "unverified", quality: "1080p", resolution: 1080, codec: "H.264", bitDepth: 8, size: null, formats: [], languages: [], season: null, episode: null, episodeEnd: null };
const populated: ContentWatchSources = { ...content, sources: [{ provider: "hdhub", title: "Example", checkedAt: null, sourcePage: "https://source.example/title/", links: [link,
  { ...link, id: "download", kind: "download", label: "File", url: "https://hubcdn.club/file/example", host: "hubcdn.club" }] }] };

beforeEach(() => {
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
    expect(screen.getByRole("tab", { name: /Download/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: /Get link/ })).toBeInTheDocument();
    showTab(/Watch/);
    const watchLink = await screen.findByRole("link", { name: /Watch Example/ });
    expect(watchLink).toHaveAttribute("href", link.url);
    expect(watchLink).toHaveAttribute("target", "_blank");
    expect(watchLink).not.toHaveTextContent("HDStream");
    expect(watchLink).not.toHaveTextContent(link.host);
    expect(watchLink).toHaveTextContent("1080p");
    expect(document.querySelector("video")).toBeNull();
    expect(screen.getByRole("button", { name: "Search again" })).toBeDisabled();
    expect((mocks.read.mock.calls[0][2] as AbortSignal).aborted).toBe(true);
    await act(async () => oldResolve(content));
    expect(screen.getByRole("link", { name: /Watch Example/ })).toBeInTheDocument();
    showTab(/Download/);
    expect(await screen.findByRole("button", { name: /Get link/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Watch Example/ })).not.toBeInTheDocument();
    await act(async () => finish({ ...result, content: populated, status: "imported" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Search again" })).toBeEnabled());
  });
  it("shows catalog progress and stops without reporting a search failure", async () => {
    let notify!: (event: SourceSearchEvent) => void;
    mocks.search.mockImplementation((_identity, emit) => { notify = emit; return new Promise(() => {}); });
    render(view()); await open();
    act(() => notify({ type: "progress", completed: 3, total: 8, message: "Searching catalogs…" }));
    expect(screen.getByRole("progressbar", { name: "Searching catalogs" })).toHaveAttribute("value", "3");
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
    const play = await screen.findByRole("button", { name: "Play here" });
    expect(mocks.resolve).not.toHaveBeenCalled();
    fireEvent.click(play);
    expect(await screen.findByTestId("videojs-player")).toHaveTextContent(url);
    expect(mocks.resolve).toHaveBeenCalledWith({ contentId: 420, contentType: "movie" }, link.id, expect.any(AbortSignal), true);
    showTab(/Download/);
    expect(screen.queryByTestId("videojs-player")).not.toBeInTheDocument();
  });

  it("opens Watch on the requested episode and lists episodes before any files are found", async () => {
    render(<QueryClientProvider client={client}><DeferredWatchSources contentId={42009} title="Black Mirror" contentType="tv"
      variant="episode" season={1} episode={1} seasonGuide={[{ season_number: 1, episode_count: 3 }]} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    expect(await screen.findByRole("tab", { name: /Watch/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.change(screen.getByRole("combobox", { name: "Episode" }), { target: { value: "3" } });
    fireEvent.click(await screen.findByText("Try an external player"));
    expect(screen.getByRole("link", { name: "Open player in new tab" })).toHaveAttribute("href", "https://vidlink.pro/tv/42009/1/3");
    showTab(/Download/);
    expect(screen.queryByRole("link", { name: /Open player/ })).not.toBeInTheDocument();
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
    showTab(/Watch/);
    expect(await screen.findByRole("link", { name: /Watch Example/ })).toBeInTheDocument();
    mocks.search.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Search again" }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(2));
    const signal = mocks.search.mock.calls[1][2] as AbortSignal;
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(signal.aborted).toBe(true);
  });
});
