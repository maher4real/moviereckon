import type { QueryClient } from "@tanstack/react-query";
import {
  getServerBollywoodMovies,
  getServerHollywoodMovies,
  getServerMovieCredits,
  getServerMovieDetails,
  getServerMovieKeywords,
  getServerMovieReleaseDates,
  getServerMovieVideos,
  getServerMovieWatchProviders,
  getServerPersonCombinedCredits,
  getServerPersonDetails,
  getServerPopularTVShows,
  getServerSimilarMovies,
  getServerSimilarTVShows,
  getServerTVSeasonDetails,
  getServerTVShowCredits,
  getServerTVShowDetails,
  getServerTVShowKeywords,
  getServerTVShowVideos,
  getServerTVWatchProviders,
  getServerTrendingMovies,
  getServerTrendingTVShows,
} from "@/backend/providers/tmdb/tmdbServer";
import {
  POPULAR_SUGGESTIONS_QUERY_KEY,
  buildPopularSuggestions,
} from "@/shared/lib/popularSuggestions";
import { prefetchUpcomingQueries, type SearchParams } from "./upcoming";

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

export function isShowcaseRoute(pathname: string): boolean {
  return pathname === "/" || pathname === "/auth";
}

export async function prefetchRouteData(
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
