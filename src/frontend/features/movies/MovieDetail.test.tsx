import type { WatchSourceLink } from "@/shared/types/watchSources";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MovieDetail from "./MovieDetail";

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  useLocation: vi.fn(),
  useAuth: vi.fn(),
  useUserData: vi.fn(),
  useWatchlist: vi.fn(),
}));

vi.mock("@/frontend/features/watch/useWorkingWatchLinks", () => ({ useWorkingWatchLinks: (links: WatchSourceLink[]) => ({
  confirmed: links.map((link) => ({ link, check: { checkedAt: "2026-10-24T00:00:00Z", downloads: [] } })),
  isChecking: false, isError: false, refresh: vi.fn(), reject: vi.fn(),
}) }));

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
  getMovieDetails: vi.fn(),
  getMovieCredits: vi.fn(),
  getMovieReleaseDates: vi.fn(),
  getMovieVideos: vi.fn(),
  getMovieKeywords: vi.fn(),
  getSimilarMovies: vi.fn(),
  getMovieWatchProviders: vi.fn(),
  getBackdropUrl: () => "/backdrop.jpg",
  getPosterUrl: () => "/poster.jpg",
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

const movie = {
  id: 693134,
  title: "Dune: Part Two",
  original_title: "Dune: Part Two",
  tagline: "",
  overview: "A test movie",
  poster_path: "/dune.jpg",
  backdrop_path: null,
  release_date: "2024-03-01",
  vote_average: 8.4,
  vote_count: 1200,
  popularity: 100,
  genre_ids: [878],
  original_language: "en",
  adult: false,
  video: false,
  genres: [{ id: 878, name: "Science Fiction" }],
  production_countries: [],
  status: "Released",
  runtime: 166,
  budget: 190000000,
  revenue: 700000000,
  imdb_id: "tt15239678",
  homepage: "",
};

describe("MovieDetail", () => {
  it("opens a movie server inside the Watch popup for regular users", async () => {
    const query = mocks.useQuery.getMockImplementation()!;
    mocks.useQuery.mockImplementation((options) => options.queryKey[0] === "watch-sources" ? {
      data: { sources: [{ links: [{ id: "movie-watch", label: "WATCH", url: "https://hdstream4u.com/file/movie1234567", host: "player.example",
        kind: "watch", scope: "movie", quality: "1080p", codec: "H.264", size: null }] }] },
      isLoading: false, isError: false,
    } : query(options));
    render(<MovieDetail />);
    expect(screen.queryByRole("region", { name: "Watch movie" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Watch movie" }));
    const popup = await screen.findByRole("dialog", { name: "Dune: Part Two" });
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /Watch/ }), { button: 0, ctrlKey: false });
    fireEvent.click(within(popup).getByText("Other links"));
    expect(within(popup).getByRole("link", { name: "cinesrc.st" })).toHaveAttribute("href", "https://cinesrc.st/embed/movie/693134");
    expect(within(popup).queryByRole("button", { name: /Play Server/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Search again" })).toBeInTheDocument();
  });

  it("shows the per-movie search action for admins", async () => {
    mocks.useAuth.mockReturnValue({ user: { id: "admin", role: "admin" } });
    render(<MovieDetail />);
    fireEvent.click(screen.getByRole("button", { name: "Watch movie" }));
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

    mocks.useParams.mockReturnValue({ id: "693134" });
    mocks.useNavigate.mockReturnValue(vi.fn());
    mocks.useLocation.mockReturnValue({ state: null, pathname: "/movie/693134", search: "", hash: "" });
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
      if (key === "movie") return { data: movie, isLoading: false, isError: false };
      if (key === "movie-credits") return { data: { cast: [], crew: [] } };
      if (key === "movie-videos") return { data: { results: [] } };
      if (key === "similar-movies") return { data: { results: [] }, isLoading: false };
      if (key === "movie-watch-providers") return { data: { results: {} } };
      if (key === "movie-release-dates") return { data: { results: [] } };
      if (key === "movie-keywords") return { data: [] };
      return { data: undefined, isLoading: false, isError: false };
    });
  });

  it("shows a share action in the movie detail action row", () => {
    render(<MovieDetail />);

    expect(screen.getAllByRole("button", { name: /share/i })).toHaveLength(2);
  });
});
