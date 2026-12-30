import type { QueryClient } from "@tanstack/react-query";
import type { DiscoverFilters, Movie, TVShow } from "@/shared/types/tmdb";
import {
  getServerMovieGenres,
  getServerTVGenres,
  discoverServerMovies,
  discoverServerTVShows,
} from "@/backend/providers/tmdb/tmdbServer";

export type SearchParams = Record<string, string | string[] | undefined>;
type UpcomingSection = "all" | "movies" | "series";
type MovieSectionFilter = "all" | "bollywood" | "hollywood";

interface UpcomingPage {
  results: (Movie | TVShow)[];
  total_pages: number;
  page: number;
  total_results: number;
}

const BOLLYWOOD_LANGUAGE_LIST = ["hi", "gu", "ta", "te", "kn"] as const;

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

export async function prefetchUpcomingQueries(queryClient: QueryClient, searchParams: SearchParams) {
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
