import App from "@/frontend/app/App";
import { installGlobalSafeLogging } from "@/shared/lib/safeLogging";
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { MongoUser } from "@/frontend/lib/mongodbClient";
import type { DiscoverFilters, Movie, TVShow } from "@/shared/lib/tmdb";
import {
  discoverServerMovies,
  discoverServerTVShows,
  getServerBollywoodMovies,
  getServerHollywoodMovies,
  getServerMovieCredits,
  getServerMovieDetails,
  getServerMovieGenres,
  getServerMovieKeywords,
  getServerMovieReleaseDates,
  getServerMovieVideos,
  getServerMovieWatchProviders,
  getServerPersonCombinedCredits,
  getServerPersonDetails,
  getServerPopularTVShows,
  getServerSimilarMovies,
  getServerSimilarTVShows,
  getServerTVGenres,
  getServerTVSeasonDetails,
  getServerTVShowCredits,
  getServerTVShowDetails,
  getServerTVShowKeywords,
  getServerTVShowVideos,
  getServerTVWatchProviders,
  getServerTrendingMovies,
  getServerTrendingTVShows,
} from "@/backend/services/tmdbServer";
import {
  POPULAR_SUGGESTIONS_QUERY_KEY,
  buildPopularSuggestions,
} from "@/shared/lib/popularSuggestions";
import { getUserById, getUserFromRequest } from "@/backend/api/lib/auth";

installGlobalSafeLogging();

type SearchParams = Record<string, string | string[] | undefined>;
type PageParams = {
  slug?: string | string[];
};

type SpaPageProps = {
  params?: Promise<PageParams>;
  searchParams?: Promise<SearchParams>;
};

type UpcomingSection = "all" | "movies" | "series";
type MovieSectionFilter = "all" | "bollywood" | "hollywood";

interface UpcomingPage {
  results: (Movie | TVShow)[];
  total_pages: number;
  page: number;
  total_results: number;
}

const SSR_PREFETCH_BUDGET_MS = 1200;
// Landing and sign-in only need three cached lists for their poster showcase;
// never let a cold TMDB call hold that HTML for long.
const SSR_SHOWCASE_PREFETCH_BUDGET_MS = 600;

const BOLLYWOOD_LANGUAGE_LIST = ["hi", "gu", "ta", "te", "kn"] as const;

function normalizePathname(slug: string | string[] | undefined): string {
  if (!slug) return "/";
  const segments = Array.isArray(slug) ? slug : [slug];
  const normalized = segments.map((segment) => encodeURIComponent(segment)).join("/");
  return normalized.length > 0 ? `/${normalized}` : "/";
}

const formatLocalDate = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const isValidDateKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function getSearchParam(searchParams: SearchParams, key: string): string | undefined {
  const value = searchParams[key];
  if (Array.isArray(value)) return value[0];
  return value;
}

function normalizeSearch(searchParams: SearchParams | undefined): string {
  if (!searchParams) return "";
  const urlSearch = new URLSearchParams();

  Object.entries(searchParams).forEach(([key, value]) => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((item) => {
        urlSearch.append(key, item);
      });
      return;
    }
    urlSearch.set(key, value);
  });

  const queryString = urlSearch.toString();
  return queryString ? `?${queryString}` : "";
}

function getShortContentRedirectPath(pathname: string): string | null {
  const movieMatch = /^\/m\/(\d+)\/?$/.exec(pathname);
  if (movieMatch) return `/movie/${movieMatch[1]}`;

  const tvMatch = /^\/s\/(\d+)\/?$/.exec(pathname);
  if (tvMatch) return `/tv/${tvMatch[1]}`;

  return null;
}

const AUTH_COOKIE_PATTERN = /(?:^|;\s*)(?:moviereckon_access|moviereckon_refresh|[^=;\s]*better-auth[^=;\s]*)=/i;

async function resolveInitialUser(): Promise<{
  user: MongoUser | null;
  // True when the request carried no session cookie at all, so "anonymous" is
  // authoritative and the client can skip its /me + refresh round trips.
  knownAnonymous: boolean;
}> {
  try {
    const requestHeaders = await headers();
    const knownAnonymous = !AUTH_COOKIE_PATTERN.test(requestHeaders.get("cookie") ?? "");
    if (knownAnonymous) return { user: null, knownAnonymous };

    const payload = await getUserFromRequest({ headers: requestHeaders });
    if (!payload) return { user: null, knownAnonymous: false };
    const user = await getUserById(payload.id);
    return { user: (user as MongoUser | null) ?? null, knownAnonymous: false };
  } catch (error) {
    console.error("SSR auth bootstrap failed:", error);
    return { user: null, knownAnonymous: false };
  }
}

async function prefetchSearchQueries(queryClient: QueryClient) {
  await queryClient.prefetchQuery({
    queryKey: POPULAR_SUGGESTIONS_QUERY_KEY,
    queryFn: async () => {
      const [moviesResult, tvResult] = await Promise.allSettled([
        getServerTrendingMovies("week"),
        getServerTrendingTVShows("week"),
      ]);
      return buildPopularSuggestions(moviesResult, tvResult);
    },
  });
}

// The landing hero, the sign-in showcase and the auth transition overlay all
// read these three lists. Rendering them on the server means the first HTML
// already shows the real posters, instead of built-in fallbacks that are
// downloaded and then replaced (a second set of images plus a layout shift).
async function prefetchShowcaseQueries(queryClient: QueryClient) {
  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ["trending-movies"],
      queryFn: () => getServerTrendingMovies("week"),
    }),
    queryClient.prefetchQuery({
      queryKey: ["trending-tv-week"],
      queryFn: () => getServerTrendingTVShows("week"),
    }),
    queryClient.prefetchQuery({
      queryKey: ["bollywood-movies"],
      queryFn: () => getServerBollywoodMovies(),
    }),
  ]);
}

async function prefetchHomeCriticalQueries(queryClient: QueryClient) {
  await Promise.allSettled([
    // The hero and the first two shelves render from these before any
    // secondary shelf is enabled.
    queryClient.prefetchQuery({
      queryKey: ["trending-movies"],
      queryFn: () => getServerTrendingMovies("week"),
    }),
    queryClient.prefetchQuery({
      queryKey: ["trending-tv-week"],
      queryFn: () => getServerTrendingTVShows("week"),
    }),
    queryClient.prefetchQuery({
      queryKey: ["popular-tv"],
      queryFn: () => getServerPopularTVShows(),
    }),
  ]);
}

async function prefetchMovieDetailQueries(queryClient: QueryClient, movieId: number) {
  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ["movie", movieId],
      queryFn: () => getServerMovieDetails(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["movie-credits", movieId],
      queryFn: () => getServerMovieCredits(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["movie-videos", movieId],
      queryFn: () => getServerMovieVideos(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["similar-movies", movieId],
      queryFn: () => getServerSimilarMovies(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["movie-watch-providers", movieId],
      queryFn: () => getServerMovieWatchProviders(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["movie-release-dates", movieId],
      queryFn: () => getServerMovieReleaseDates(movieId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["movie-keywords", movieId],
      queryFn: () => getServerMovieKeywords(movieId),
    }),
  ]);
}

async function prefetchTVDetailQueries(queryClient: QueryClient, tvId: number) {
  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ["tv", tvId],
      queryFn: () => getServerTVShowDetails(tvId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-credits", tvId],
      queryFn: () => getServerTVShowCredits(tvId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-videos", tvId],
      queryFn: () => getServerTVShowVideos(tvId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["similar-tv", tvId],
      queryFn: () => getServerSimilarTVShows(tvId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-watch-providers", tvId],
      queryFn: () => getServerTVWatchProviders(tvId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-season", tvId, 1],
      queryFn: () => getServerTVSeasonDetails(tvId, 1),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-keywords", tvId],
      queryFn: () => getServerTVShowKeywords(tvId),
    }),
  ]);
}

async function prefetchPersonDetailQueries(queryClient: QueryClient, personId: number) {
  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ["person", personId],
      queryFn: () => getServerPersonDetails(personId),
    }),
    queryClient.prefetchQuery({
      queryKey: ["person-combined-credits", personId],
      queryFn: () => getServerPersonCombinedCredits(personId),
    }),
  ]);
}

async function prefetchUpcomingQueries(queryClient: QueryClient, searchParams: SearchParams) {
  const sectionParam = getSearchParam(searchParams, "section");
  const movieTypeParam = getSearchParam(searchParams, "movieType");
  const bollyLangParam = getSearchParam(searchParams, "bollyLang");
  const movieGenreParam = getSearchParam(searchParams, "movieGenre");
  const seriesGenreParam = getSearchParam(searchParams, "seriesGenre");
  const ottParam = getSearchParam(searchParams, "ott");
  const langParam = getSearchParam(searchParams, "lang");
  const dateParam = getSearchParam(searchParams, "date") || "";

  const section: UpcomingSection =
    sectionParam === "movies" || sectionParam === "series" || sectionParam === "all"
      ? sectionParam
      : "all";
  const movieSectionFilter: MovieSectionFilter =
    movieTypeParam === "bollywood" || movieTypeParam === "hollywood" || movieTypeParam === "all"
      ? movieTypeParam
      : "all";
  const bollywoodLanguage = bollyLangParam || "all";
  const movieGenre = movieGenreParam || "";
  const seriesGenre = seriesGenreParam || "";
  const seriesOtt = ottParam || "all";
  const seriesLanguage = langParam || "all";
  const selectedFilterDate = isValidDateKey(dateParam) ? dateParam : "all";

  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ["movie-genres"],
      queryFn: () => getServerMovieGenres(),
    }),
    queryClient.prefetchQuery({
      queryKey: ["tv-genres"],
      queryFn: () => getServerTVGenres(),
    }),
  ]);

  await queryClient.prefetchInfiniteQuery({
    queryKey: [
      "upcoming-infinite",
      section,
      movieSectionFilter,
      bollywoodLanguage,
      movieGenre,
      seriesGenre,
      seriesOtt,
      seriesLanguage,
      selectedFilterDate,
    ],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const page = Number(pageParam) || 1;
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = formatLocalDate(tomorrow);
      const releaseDateGte = selectedFilterDate === "all" ? tomorrowStr : selectedFilterDate;
      const releaseDateLte = selectedFilterDate === "all" ? undefined : selectedFilterDate;

      if (section === "movies") {
        const baseFilters: DiscoverFilters = {
          page,
          sort_by: "primary_release_date.asc",
          with_genres: movieGenre || undefined,
          "primary_release_date.gte": releaseDateGte,
          "primary_release_date.lte": releaseDateLte,
        };

        if (movieSectionFilter === "bollywood" && bollywoodLanguage === "all") {
          const languageResponses = await Promise.allSettled(
            BOLLYWOOD_LANGUAGE_LIST.map((language) =>
              discoverServerMovies({
                ...baseFilters,
                with_original_language: language,
                region: "IN",
              }),
            ),
          );

          const successfulPages = languageResponses.flatMap((response) =>
            response.status === "fulfilled" ? [response.value] : [],
          );

          if (successfulPages.length === 0) {
            return { page, results: [], total_pages: 1, total_results: 0 } satisfies UpcomingPage;
          }

          const deduped = new Map<number, Movie>();
          successfulPages.forEach((data) => {
            (data.results || []).forEach((movie) => {
              if (!deduped.has(movie.id)) deduped.set(movie.id, movie);
            });
          });

          const mergedResults = Array.from(deduped.values()).sort((a, b) => {
            const dateCompare = (a.release_date || "9999-12-31").localeCompare(
              b.release_date || "9999-12-31",
            );
            if (dateCompare !== 0) return dateCompare;
            return (b.popularity || 0) - (a.popularity || 0);
          });

          return {
            page,
            results: mergedResults,
            total_pages: Math.max(...successfulPages.map((data) => data.total_pages || 1)),
            total_results: successfulPages.reduce(
              (total, data) => total + (data.total_results || 0),
              0,
            ),
          } satisfies UpcomingPage;
        }

        const filters: DiscoverFilters = { ...baseFilters };

        if (movieSectionFilter === "hollywood") {
          filters.with_original_language = "en";
          filters.region = "US";
        }

        if (movieSectionFilter === "bollywood") {
          filters.region = "IN";
          if (bollywoodLanguage !== "all") {
            filters.with_original_language = bollywoodLanguage;
          }
        }

        return discoverServerMovies(filters) as Promise<UpcomingPage>;
      }

      if (section === "series") {
        const filters: DiscoverFilters = {
          page,
          sort_by: "first_air_date.asc",
          with_genres: seriesGenre || undefined,
          with_original_language: seriesLanguage === "all" ? undefined : seriesLanguage,
          "first_air_date.gte": releaseDateGte,
          "first_air_date.lte": releaseDateLte,
        };

        if (seriesOtt !== "all") {
          filters.with_watch_providers = seriesOtt;
          filters.watch_region = "US";
        }

        return discoverServerTVShows(filters) as Promise<UpcomingPage>;
      }

      const [upcomingMovies, upcomingSeries] = await Promise.all([
        discoverServerMovies({
          page,
          sort_by: "primary_release_date.asc",
          "primary_release_date.gte": releaseDateGte,
          "primary_release_date.lte": releaseDateLte,
        }).catch(() => ({
          page,
          results: [] as Movie[],
          total_pages: 1,
          total_results: 0,
        })),
        discoverServerTVShows({
          page,
          sort_by: "first_air_date.asc",
          "first_air_date.gte": releaseDateGte,
          "first_air_date.lte": releaseDateLte,
        }).catch(() => ({
          page,
          results: [] as TVShow[],
          total_pages: 1,
          total_results: 0,
        })),
      ]);

      return {
        page,
        results: [...(upcomingMovies.results || []), ...(upcomingSeries.results || [])],
        total_pages: Math.max(upcomingMovies.total_pages || 1, upcomingSeries.total_pages || 1),
        total_results: (upcomingMovies.total_results || 0) + (upcomingSeries.total_results || 0),
      } satisfies UpcomingPage;
    },
    getNextPageParam: (lastPage: UpcomingPage) => {
      if (!lastPage?.page || !lastPage?.total_pages) return undefined;
      return lastPage.page < lastPage.total_pages ? lastPage.page + 1 : undefined;
    },
  });
}

function isShowcaseRoute(pathname: string): boolean {
  return pathname === "/" || pathname === "/auth";
}

async function prefetchRouteData(
  queryClient: QueryClient,
  pathname: string,
  searchParams: SearchParams,
  hasAuthenticatedUser: boolean,
) {
  if (isShowcaseRoute(pathname)) {
    // Signed-in members are redirected from both routes, so skip the work.
    if (!hasAuthenticatedUser) await prefetchShowcaseQueries(queryClient);
    return;
  }

  if (!hasAuthenticatedUser) return;

  if (pathname === "/home") {
    await prefetchHomeCriticalQueries(queryClient);
    return;
  }

  if (pathname === "/search") {
    await prefetchSearchQueries(queryClient);
    return;
  }

  if (pathname === "/upcoming") {
    await prefetchUpcomingQueries(queryClient, searchParams);
    return;
  }

  const movieMatch = /^\/movie\/(\d+)$/.exec(pathname);
  if (movieMatch) {
    const movieId = Number(movieMatch[1]);
    if (movieId > 0) {
      await prefetchMovieDetailQueries(queryClient, movieId);
    }
    return;
  }

  const tvMatch = /^\/tv\/(\d+)$/.exec(pathname);
  if (tvMatch) {
    const tvId = Number(tvMatch[1]);
    if (tvId > 0) {
      await prefetchTVDetailQueries(queryClient, tvId);
    }
    return;
  }

  const personMatch = /^\/person\/(\d+)$/.exec(pathname);
  if (personMatch) {
    const personId = Number(personMatch[1]);
    if (personId > 0) {
      await prefetchPersonDetailQueries(queryClient, personId);
    }
  }
}

export default async function SpaPage({ params, searchParams }: SpaPageProps) {
  const resolvedParams = (await params) ?? {};
  const resolvedSearchParams = (await searchParams) ?? {};

  const pathname = normalizePathname(resolvedParams.slug);
  const queryString = normalizeSearch(resolvedSearchParams);
  const shortContentRedirectPath = getShortContentRedirectPath(pathname);
  if (shortContentRedirectPath) {
    redirect(`${shortContentRedirectPath}${queryString}`);
  }

  const { user: initialUser, knownAnonymous } = await resolveInitialUser();

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // The client retries on its own; a server retry only delays first paint.
        retry: 0,
        staleTime: 1000 * 60 * 10,
        gcTime: 1000 * 60 * 60,
      },
    },
  });

  // Never hold the HTML on a slow TMDB response. Whatever finished within the
  // budget is dehydrated (only successful queries are), the rest loads client-side.
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    prefetchRouteData(queryClient, pathname, resolvedSearchParams, Boolean(initialUser)).catch(() => undefined),
    new Promise<void>((resolve) => {
      budgetTimer = setTimeout(
        resolve,
        isShowcaseRoute(pathname) ? SSR_SHOWCASE_PREFETCH_BUDGET_MS : SSR_PREFETCH_BUDGET_MS,
      );
    }),
  ]);
  clearTimeout(budgetTimer);
  const dehydratedState = dehydrate(queryClient);

  return (
    <App
      initialLocation={`${pathname}${queryString}`}
      dehydratedState={dehydratedState}
      initialUser={initialUser}
      authResolved={Boolean(initialUser) || knownAnonymous}
    />
  );
}
