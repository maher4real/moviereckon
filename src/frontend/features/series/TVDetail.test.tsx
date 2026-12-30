import type { WatchSourceLink } from "@/shared/types/watchSources";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TVDetail from "./TVDetail";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  useLocation: vi.fn(),
  useAuth: vi.fn(),
  useUserData: vi.fn(),
  useWatchlist: vi.fn(),
}));

const checkTime = new Date().toISOString();
vi.mock("@/frontend/features/watch/useWorkingWatchLinks", () => ({ useWorkingWatchLinks: (links: WatchSourceLink[]) => ({
  confirmed: links.map((link) => ({ link, check: { checkedAt: checkTime, playable: link.kind === "watch",
    playbackSources: [{ url: "https://example.com/" + link.id, format: "mp4" }],
    downloads: link.kind === "download" ? [{url: link.url, filename: "season.zip", contentType: "application/zip"}] : [] } })),
  isChecking: false, isError: false, refresh: vi.fn(), reject: vi.fn(),
}) }));

vi.mock("@/frontend/features/player/probePlayback", () => ({ probePlayback: async (files: unknown[]) => files }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: mocks.useQuery,
  useQueryClient: () => ({ setQueryData: vi.fn() }),
}));

vi.mock("react-router-dom", () => ({
  useParams: mocks.useParams,
  useNavigate: mocks.useNavigate,
  useLocation: mocks.useLocation,
}));

vi.mock("@/frontend/features/auth/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

vi.mock("@/frontend/hooks/useUserData", () => ({
  useUserData: mocks.useUserData,
}));

vi.mock("@/frontend/features/watchlist/useWatchlist", () => ({
  useWatchlist: mocks.useWatchlist,
}));

vi.mock("@/shared/lib/tmdb", () => ({
  getTVShowDetails: vi.fn(),
  getTVShowCredits: vi.fn(),
  getTVShowVideos: vi.fn(),
  getTVShowKeywords: vi.fn(),
  getSimilarTVShows: vi.fn(),
  getTVSeasonDetails: vi.fn(),
  getTVWatchProviders: vi.fn(),
  getBackdropUrl: () => "/backdrop.jpg",
  getPosterUrl: () => "/poster.jpg",
  getStillUrl: () => "/still.jpg",
  getYouTubeTrailerUrl: () => null,
  getLanguageLabel: () => "English",
}));

vi.mock("@/frontend/components/layout/Header", () => ({
  default: () => <div data-testid="header" />,
}));

vi.mock("@/frontend/components/layout/Footer", () => ({
  default: () => <div data-testid="footer" />,
}));

vi.mock("@/frontend/components/layout/BottomNav", () => ({
  default: () => <div data-testid="bottom-nav" />,
}));

vi.mock("@/frontend/components/media/ContentCarousel", () => ({
  default: () => <div data-testid="content-carousel" />,
}));

vi.mock("@/frontend/features/detail/WhereToWatch", () => ({
  default: () => <div data-testid="where-to-watch" />,
}));

vi.mock("@/frontend/features/detail/CastList", () => ({
  default: () => <div data-testid="cast-list" />,
}));

vi.mock("@/frontend/components/media/MediaImage", () => ({
  default: ({ alt = "" }: { alt?: string }) => <img alt={alt} />,
}));

vi.mock("@/frontend/features/reviews/CommentsSection", () => ({
  default: () => <div data-testid="comments-section" />,
}));

const tvShow = {
  id: 321,
  name: "Signal Show",
  original_name: "Signal Show",
  tagline: "",
  overview: "A test show",
  poster_path: null,
  backdrop_path: null,
  first_air_date: "2024-01-01",
  vote_average: 8.2,
  vote_count: 500,
  popularity: 50,
  genre_ids: [18],
  original_language: "en",
  origin_country: ["US"],
  genres: [{ id: 18, name: "Drama" }],
  status: "Returning Series",
  type: "Scripted",
  number_of_seasons: 1,
  number_of_episodes: 8,
  episode_run_time: [45],
  seasons: [
    {
      id: 1,
      name: "Season 1",
      overview: "",
      poster_path: null,
      air_date: "2024-01-01",
      episode_count: 8,
      season_number: 1,
    },
  ],
};

const chosen = (scope: HTMLElement, group: string) => within(within(scope).getByRole("group", { name: group })).getByRole("button", { pressed: true });

describe("TVDetail", () => {
  it("opens only the matching episode and resets popup scope after changing seasons", async () => {
    const query = mocks.useQuery.getMockImplementation()!;
    mocks.useQuery.mockImplementation((options) => {
      if (options.queryKey[0] === "tv") return { data: { ...tvShow, seasons: [tvShow.seasons[0],
        { ...tvShow.seasons[0], id: 2, name: "Season 2", season_number: 2 }] }, isLoading: false, isError: false };
      if (options.queryKey[0] === "tv-season") return { data: { episodes: [1, 2].map((episode) => ({
        id: Number(options.queryKey[2]) * 10 + episode, episode_number: episode, name: `Episode ${episode}`,
        still_path: null, air_date: null, vote_average: 0, overview: "A test episode", runtime: 40,
      })) }, isLoading: false };
      if (options.queryKey[0] === "watch-sources") return { data: { sources: [{ links: [
        { id: "ep1", label: "WATCH", url: "https://hdstream4u.com/file/s1e1abcdefgh", host: "player.example", kind: "watch", scope: "episode", season: 1, episode: 1 },
        { id: "ep2", label: "WATCH", url: "https://hdstream4u.com/file/s2e1abcdefgh", host: "player.example", kind: "watch", scope: "episode", season: 2, episode: 1 },
        { id: "pack1", label: "720p season pack", url: "https://hubcdn.club/file/season1", host: "download.example", kind: "download", scope: "season", season: 1 },
        { id: "pack2", label: "1080p season pack", url: "https://hubcdn.club/file/season2", host: "download.example", kind: "download", scope: "season", season: 2 },
      ] }] }, isLoading: false, isError: false };
      return query(options);
    });
    render(<TVDetail />);
    expect(screen.queryByLabelText("Links for season 1 episode 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Watch episode 1" }));
    const popup = await screen.findByRole("dialog");
    await within(popup).findByRole("group", { name: "Season" });
    expect(chosen(popup, "Season")).toHaveTextContent("Season 1");
    expect(chosen(popup, "Episode")).toHaveTextContent("1");
    fireEvent.mouseDown(within(popup).getByRole("tab", { name: /Watch/ }), { button: 0, ctrlKey: false });
    fireEvent.click(within(popup).getByText("Other links"));
    expect(within(popup).getByRole("link", { name: "cinesrc.st" })).toHaveAttribute("href", "https://cinesrc.st/embed/tv/321?s=1&e=1&autonext=false");
    expect(within(popup).queryByTitle(/embedded player/)).not.toBeInTheDocument();
    fireEvent.click(within(popup).getByRole("button", { name: "Close" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Season 2" }));
    fireEvent.click(await screen.findByRole("button", { name: "Watch episode 1" }));
    const second = await screen.findByRole("dialog");
    await within(second).findByRole("group", { name: "Season" });
    expect(chosen(second, "Season")).toHaveTextContent("Season 2");
    fireEvent.mouseDown(within(second).getByRole("tab", { name: /Watch/ }), { button: 0, ctrlKey: false });
    fireEvent.click(within(second).getByText("Other links"));
    expect(within(second).getByRole("link", { name: "cinesrc.st" })).toHaveAttribute("href", "https://cinesrc.st/embed/tv/321?s=2&e=1&autonext=false");
  });

  it("lists series watch servers together and keeps the download pack groups", async () => {
    const query = mocks.useQuery.getMockImplementation()!;
    mocks.useQuery.mockImplementation((options) => {
      if (options.queryKey[0] === "watch-sources") return { data: { sources: [{ links: [
        { id: "e2", label: "WATCH E2", url: "https://hdstream4u.com/file/s1e2abcdefgh", host: "player.example", kind: "watch", scope: "episode", season: 1, episode: 2 },
        { id: "e1", label: "WATCH E1", url: "https://hdstream4u.com/file/s1e1abcdefgh", host: "player.example", kind: "watch", scope: "episode", season: 1, episode: 1 },
        { id: "e1b", label: "WATCH E1 mirror", url: "https://hdstream4u.com/file/s1e1ijklmnop", host: "mirror.example", kind: "watch", scope: "episode", season: 1, episode: 1 },
        { id: "pack", label: "720p season pack", url: "https://hubcdn.club/file/season1", host: "download.example", kind: "download", scope: "season", season: 1 },
        { id: "pack2", label: "1080p season pack", url: "https://hubcdn.club/file/season2", host: "download.example", kind: "download", scope: "season", season: 2 },
      ] }] }, isLoading: false, isError: false };
      return query(options);
    });
    render(<TVDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Watch series" }));
    const popup = await screen.findByRole("dialog");

    fireEvent.click(within(await within(popup).findByRole("group", { name: "Season" })).getByRole("button", { name: "All seasons" }));
    fireEvent.mouseDown(within(popup).getByRole("tab", { name: /Download/ }), { button: 0, ctrlKey: false });
    const packHeadings = (await within(popup).findAllByRole("heading", { level: 4 })).map((heading) => heading.textContent);
    expect(packHeadings).toEqual(["Season 1 pack1", "Season 2 pack1"]);

    fireEvent.mouseDown(within(popup).getByRole("tab", { name: /Watch/ }), { button: 0, ctrlKey: false });
    expect(within(popup).queryByRole("heading", { level: 4 })).not.toBeInTheDocument();
    const servers = within(popup).getByRole("list", { name: "Watch servers" });
    await within(servers).findByText("Server 3");
    expect(within(servers).getAllByRole("listitem").filter((row) => row.parentElement === servers)).toHaveLength(3);
    expect(within(servers).queryByRole("link")).not.toBeInTheDocument();
    expect(within(servers).getAllByText("S1 · E1")).toHaveLength(2);
    expect(within(servers).getByText("S1 · E2")).toBeInTheDocument();
  });

  it("shows the per-series popup search for admins", async () => {
    mocks.useAuth.mockReturnValue({ user: { id: "admin", role: "admin" } });
    render(<TVDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Watch series" }));
    expect(await screen.findByRole("button", { name: "Search again" })).toBeInTheDocument();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
    class ResizeObserverMock {
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );

    mocks.useParams.mockReturnValue({ id: "321" });
    mocks.useNavigate.mockReturnValue(vi.fn());
    mocks.useLocation.mockReturnValue({ state: null, pathname: "/tv/321", search: "", hash: "" });
    mocks.useAuth.mockReturnValue({ user: { id: "user_1" } });
    mocks.useUserData.mockReturnValue({
      addToWatchHistory: vi.fn(),
      isWatched: () => false,
      toggleLike: vi.fn(),
      isLiked: () => false,
      getFeedback: () => null,
      setFeedback: vi.fn(),
    });
    mocks.useWatchlist.mockReturnValue({
      isInWatchlist: () => false,
      toggleItem: vi.fn(),
    });
    mocks.useQuery.mockImplementation(({ queryKey }: { queryKey: unknown[] }) => {
      const key = queryKey[0];
      if (key === "tv") return { data: tvShow, isLoading: false, isError: false };
      if (key === "tv-credits") return { data: { cast: [], crew: [] } };
      if (key === "tv-videos") return { data: { results: [] } };
      if (key === "similar-tv") return { data: { results: [] }, isLoading: false };
      if (key === "tv-season") return { data: { episodes: [] }, isLoading: false };
      if (key === "tv-watch-providers") return { data: { results: {} } };
      if (key === "tv-keywords") return { data: [] };
      return { data: undefined, isLoading: false, isError: false };
    });
  });

  it("shows like and dislike reactions in the TV detail action row", () => {
    render(<TVDetail />);

    expect(screen.getByRole("button", { name: /^Like$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Dislike$/i })).toBeInTheDocument();
  });

  it("shows a share action in the TV detail action row", () => {
    render(<TVDetail />);

    expect(screen.getAllByRole("button", { name: /share/i })).toHaveLength(2);
  });
});
