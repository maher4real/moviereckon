/**
 * GET /api/user/recommendations
 * Build personalized recommendations server-side to avoid client fan-out requests.
 */
import type { VercelRequest, VercelResponse } from "@/backend/api/lib/http";
import { connectToDatabase } from "@/backend/database/mongodb.js";
import { getUserFromRequest } from "@/backend/services/auth/auth.js";
import { consumeRateLimit, getClientIp } from "@/backend/middleware/rate-limit.js";
import { emitSecurityEvent } from "@/backend/middleware/abuse-telemetry.js";
import {
  discoverServerMovies,
  discoverServerTVShows,
  getServerMovieKeywords,
  getServerMovieRecommendationProfile,
  getServerMovieRecommendations,
  getServerNowPlayingMovies,
  getServerPopularTVShows,
  getServerSimilarMovies,
  getServerSimilarTVShows,
  getServerTopRatedMovies,
  getServerTVRecommendationProfile,
  getServerTVShowKeywords,
  getServerTVShowRecommendations,
  getServerTrendingMovies,
  getServerTrendingTVShows,
  getServerUpcomingMovies,
} from "@/backend/providers/tmdb/tmdbServer";
import {
  buildCandidateUnion,
  getContentKey,
  getRecommendations,
  normalizeTmdbItem,
  type UnifiedContentItem,
} from "@/shared/lib/recommendation";
import { buildCollaborativeBoosts } from "@/backend/services/recommendations/recommendation-collaborative";
import { enrichCandidatesWithKeywords } from "@/backend/services/recommendations/recommendation-metadata";
export { __clearRecommendationsCacheForTests } from "@/backend/services/recommendations/cache";
import {
  type SeedSignal,
  type RecommendationExplanation,
  type RecommendationsPayload,
  type TMDBListPayload,
} from "@/backend/services/recommendations/model";
import {
  cleanupCache,
  readCachedPayload,
  readLatestUserPayload,
  writeCachedPayload,
} from "@/backend/services/recommendations/cache";
import {
  toPositiveInteger,
  parseRecommendationRequest,
  toWatchHistory,
  toLikedItems,
  toWatchlistItems,
  toFeedbackItems,
  toPreferences,
  buildRecommendationRevision,
} from "@/backend/services/recommendations/inputs";
import {
  WEIGHTS,
  recencyMultiplier,
  addLanguageWeight,
  selectTopLanguages,
  getExplorationLanguages,
  filterCandidatesForRequestContext,
  pushSeed,
  getFeedbackWeight,
  toDisplayItem,
} from "@/backend/services/recommendations/candidates";

const MAX_SEEDS = 10;
const MAX_CANDIDATES = 900;
const DIVERSIFICATION_TOP_N = 220;
const DB_TIMEOUT_MS = 4500;
const TMDB_TIMEOUT_MS = 6500;
const BUILD_TIMEOUT_MS = 12_000;
const METADATA_ENRICHMENT_TIMEOUT_MS = 1800;
const COLLABORATIVE_BOOST_TIMEOUT_MS = 700;
const MAX_IP_REQUESTS = 70;
const MAX_USER_REQUESTS = 35;
const LANGUAGE_DISCOVERY_LIMIT = 4;
const CROSS_LANGUAGE_LIMIT = 2;
const LANGUAGE_GENRE_DISCOVERY_LIMIT = 2;
const KEYWORD_ENRICHMENT_LIMIT = 90;
const SOURCE_BOOSTS: Record<string, number> = {
  "recommendations:": 0.08,
  "similar:": 0.07,
  "people:": 0.05,
  "discover:": 0.03,
  "trending:": 0.02,
  "top-rated:": 0.025,
  "popular:": 0.02,
  "new-release:": 0.02,
};
async function safe<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await withTimeout(promise, TMDB_TIMEOUT_MS);
  } catch {
    return null;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("timeout"));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeout);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeout);
        reject(error);
      });
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  res.setHeader("Vary", "Cookie, Authorization");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const user = await getUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  const clientIp = getClientIp(req);
  const ipRateLimit = await consumeRateLimit(
    `recommendations:ip:${clientIp}`,
    MAX_IP_REQUESTS,
    5 * 60 * 1000,
  );
  const userRateLimit = await consumeRateLimit(
    `recommendations:user:${user.id}`,
    MAX_USER_REQUESTS,
    5 * 60 * 1000,
  );
  if (!ipRateLimit.allowed || !userRateLimit.allowed) {
    emitSecurityEvent({
      type: "rate_limit_blocked",
      outcome: "blocked",
      route: "user_recommendations",
      reason: "recommendation_limit",
      req,
      userId: user.id,
      metadata: {
        ip_source: ipRateLimit.source,
        user_source: userRateLimit.source,
      },
    });
    const retryAfter = Math.max(
      ipRateLimit.retryAfterSeconds,
      userRateLimit.retryAfterSeconds,
      30,
    );
    res.setHeader("Retry-After", String(retryAfter));
    return res
      .status(429)
      .json({ error: "Too many recommendation requests. Please try again shortly." });
  }

  let requestRevision: string | null = null;

  try {
    const requestContext = parseRecommendationRequest(req);
    const { db } = await connectToDatabase();

    const [
      watchHistoryDocs,
      likedItemsDocs,
      watchlistDocs,
      feedbackDocs,
      preferencesDoc,
    ] = await withTimeout(
      Promise.all([
        db
          .collection("watch_history")
          .find(
            { user_id: user.id },
            {
              projection: {
                content_id: 1,
                content_type: 1,
                title: 1,
                genres: 1,
                language: 1,
                watched_at: 1,
              },
            },
          )
          .sort({ watched_at: -1, _id: -1 })
          .limit(220)
          .toArray(),
        db
          .collection("liked_items")
          .find(
            { user_id: user.id },
            {
              projection: {
                content_id: 1,
                content_type: 1,
                title: 1,
                liked_at: 1,
              },
            },
          )
          .sort({ liked_at: -1, _id: -1 })
          .limit(180)
          .toArray(),
        db
          .collection("watchlist")
          .find(
            { user_id: user.id },
            {
              projection: {
                content_id: 1,
                content_type: 1,
                title: 1,
                added_at: 1,
              },
            },
          )
          .sort({ added_at: -1, _id: -1 })
          .limit(180)
          .toArray(),
        db
          .collection("content_feedback")
          .find(
            { user_id: user.id },
            {
              projection: {
                content_id: 1,
                content_type: 1,
                feedback_type: 1,
                title: 1,
                genres: 1,
                updated_at: 1,
                created_at: 1,
              },
            },
          )
          .sort({ updated_at: -1, created_at: -1, _id: -1 })
          .limit(180)
          .toArray(),
        db.collection("user_preferences").findOne(
          { user_id: user.id },
          { projection: { preferred_genres: 1, preferred_languages: 1, inferred_genres: 1, inferred_languages: 1 } },
        ),
      ]),
      DB_TIMEOUT_MS,
    );

    const watchHistory = toWatchHistory(watchHistoryDocs);
    const likedItems = toLikedItems(likedItemsDocs);
    const watchlistItems = toWatchlistItems(watchlistDocs);
    const feedbackItems = toFeedbackItems(feedbackDocs);
    const preferences = toPreferences(preferencesDoc);
    const revision = buildRecommendationRevision(
      watchHistory,
      likedItems,
      watchlistItems,
      feedbackItems,
      preferences,
    );
    requestRevision = [
      revision,
      `mode:${requestContext.mode}`,
      `seed:${requestContext.seedKeys.join(",")}`,
      `exclude:${requestContext.displayedKeys.join(",")}`,
      `genre:${requestContext.genreId || "all"}`,
      `language:${requestContext.language || "all"}`,
      `type:${requestContext.contentType}`,
    ].join("|");
    cleanupCache();

    const cachedPayload = await readCachedPayload(user.id, requestRevision);
    if (cachedPayload) {
      return res.status(200).json({ data: cachedPayload });
    }

    const payload = await withTimeout(
      (async (): Promise<RecommendationsPayload> => {
        const genreScores: Record<number, number> = {};
        const languageScores: Record<string, number> = {};
        const watchHistoryByContentKey = new Map(
          watchHistory.map((entry) => [getContentKey(entry.content_type, entry.content_id), entry]),
        );

        likedItems.forEach((item) => {
          const watched = watchHistoryByContentKey.get(
            getContentKey(item.content_type, item.content_id),
          );

          if (!watched?.genres?.length) return;

          const weight = WEIGHTS.LIKED * recencyMultiplier(item.liked_at);
          watched.genres.forEach((genreId) => {
            genreScores[genreId] = (genreScores[genreId] || 0) + weight;
          });
        });

        watchHistory.forEach((item) => {
          if (!item.genres?.length) return;
          const recentBoost = recencyMultiplier(item.watched_at);
          const baseWeight =
            recentBoost >= 0.95 ? WEIGHTS.WATCHED_RECENT : WEIGHTS.WATCHED_OLD;
          addLanguageWeight(
            languageScores,
            item.language,
            baseWeight * recentBoost * (item.content_type === "movie" ? 1.12 : 0.9),
          );
          item.genres.forEach((genreId) => {
            genreScores[genreId] = (genreScores[genreId] || 0) + baseWeight * recentBoost;
          });
        });

        feedbackItems.forEach((item) => {
          if (!item.genres?.length) return;
          if (item.feedback_type === "skip") {
            // Skipped items slightly suppress those genres
            item.genres.forEach((genreId) => {
              genreScores[genreId] = (genreScores[genreId] || 0) - 0.4;
            });
            return;
          }
          const feedbackWeight = getFeedbackWeight(item.feedback_type);
          item.genres.forEach((genreId) => {
            genreScores[genreId] = (genreScores[genreId] || 0) + feedbackWeight;
          });
        });

        // Explicit preferences get strong boosts — user set these intentionally
        preferences.preferred_genres.forEach((genreId, index) => {
          const boost = Math.max(1.2, 2.5 - index * 0.15);
          genreScores[genreId] = (genreScores[genreId] || 0) + boost;
        });

        preferences.preferred_languages.forEach((language, index) => {
          addLanguageWeight(languageScores, language, Math.max(1.2, 2.8 - index * 0.2));
        });

        preferences.inferred_genres.forEach((genreId, index) => {
          const boost = Math.max(0.55, 1.2 - index * 0.08);
          genreScores[genreId] = (genreScores[genreId] || 0) + boost;
        });

        preferences.inferred_languages.forEach((language, index) => {
          addLanguageWeight(languageScores, language, Math.max(0.5, 1.15 - index * 0.08));
        });

        const topGenres = Object.entries(genreScores)
          .filter(([, score]) => score > 0)
          .sort(([, a], [, b]) => b - a)
          .slice(0, 6)
          .map(([genreId]) => Number(genreId));

        const seedMap = new Map<string, SeedSignal>();

        likedItems.forEach((item) => {
          pushSeed(seedMap, {
            id: item.content_id,
            type: item.content_type,
            title: item.title,
            weight: WEIGHTS.LIKED * recencyMultiplier(item.liked_at),
          });
        });

        watchlistItems.forEach((item) => {
          pushSeed(seedMap, {
            id: item.content_id,
            type: item.content_type,
            title: item.title,
            weight: WEIGHTS.WATCHLIST * recencyMultiplier(item.added_at),
          });
        });

        watchHistory.forEach((item) => {
          pushSeed(seedMap, {
            id: item.content_id,
            type: item.content_type,
            title: item.title,
            weight: WEIGHTS.WATCHED_RECENT * recencyMultiplier(item.watched_at),
          });
        });

        feedbackItems.forEach((item) => {
          if (item.feedback_type === "skip") return;
          pushSeed(seedMap, {
            id: item.content_id,
            type: item.content_type,
            title: item.title,
            weight: getFeedbackWeight(item.feedback_type),
          });
        });

        if (requestContext.mode === "more-like-this") {
          requestContext.seedKeys.forEach((key, index) => {
            const [type, idText] = key.split("_");
            const id = toPositiveInteger(idText);
            if ((type === "movie" || type === "tv") && id) {
              pushSeed(seedMap, {
                id,
                type,
                title: `Selected ${type}`,
                weight: Math.max(1.6, 2.2 - index * 0.12),
              });
            }
          });
        }

        const seedSignals = Array.from(seedMap.values())
          .sort((a, b) => b.weight - a.weight)
          .slice(0, MAX_SEEDS);

        const hasExplicitPreferences =
          preferences.preferred_genres.length > 0 ||
          preferences.preferred_languages.length > 0;
        const hasPersonalizationData =
          seedSignals.length > 0 || topGenres.length > 0 || feedbackItems.length > 0;
        const hasStrongSignals =
          watchHistory.length >= 4 || likedItems.length >= 3 || feedbackItems.length >= 3;

        const seedWeights: Record<string, number> = {};
        seedSignals.forEach((seed) => {
          seedWeights[getContentKey(seed.type, seed.id)] = seed.weight;
        });

    const [trendingMovies, trendingTV, topRatedMovies, popularTV, nowPlaying, upcoming] =
      await Promise.all([
        safe(getServerTrendingMovies("week")),
        safe(getServerTrendingTVShows("week")),
        safe(getServerTopRatedMovies(1)),
        safe(getServerPopularTVShows(1)),
        safe(getServerNowPlayingMovies(1)),
        safe(getServerUpcomingMovies(1)),
      ]);

    const requestGenreFilter = requestContext.genreId
      ? requestContext.genreId.toString()
      : undefined;
    const requestLanguageFilter = requestContext.language || undefined;

    const genreMovieResults = await Promise.all(
      topGenres.slice(0, 5).flatMap((genreId, index) =>
        [1, 2].map((page) =>
          safe(
            discoverServerMovies({
              with_genres: requestGenreFilter || genreId.toString(),
              with_original_language: requestLanguageFilter,
              sort_by: index === 0 ? "popularity.desc" : "vote_average.desc",
              "vote_count.gte": index === 0 ? 100 : 180,
              page,
            }),
          ),
        ),
      ),
    );

    const genreTVResults = await Promise.all(
      topGenres.slice(0, 5).flatMap((genreId, index) =>
        [1, 2].map((page) =>
          safe(
            discoverServerTVShows({
              with_genres: requestGenreFilter || genreId.toString(),
              with_original_language: requestLanguageFilter,
              sort_by: index === 0 ? "popularity.desc" : "vote_average.desc",
              "vote_count.gte": index === 0 ? 60 : 120,
              page,
            }),
          ),
        ),
      ),
    );

    const seedProfiles = await Promise.all(
      seedSignals.map((seed) =>
        safe<unknown>(
          seed.type === "movie"
            ? getServerMovieRecommendationProfile(seed.id)
            : getServerTVRecommendationProfile(seed.id),
        ),
      ),
    );

    const similarResults = await Promise.all(
      seedSignals.map((seed) =>
        safe<TMDBListPayload>(
          seed.type === "movie"
            ? getServerSimilarMovies(seed.id)
            : getServerSimilarTVShows(seed.id),
        ),
      ),
    );

    const recommendationResults = await Promise.all(
      seedSignals.map((seed) =>
        safe<TMDBListPayload>(
          seed.type === "movie"
            ? getServerMovieRecommendations(seed.id)
            : getServerTVShowRecommendations(seed.id),
        ),
      ),
    );

    const normalizedSeedProfiles = seedProfiles
      .map((data, index) => {
        if (!data) return null;
        const seed = seedSignals[index];
        if (!seed) return null;

        return normalizeTmdbItem(data, {
          typeHint: seed.type,
          sourceTag: "seed-profile",
        });
      })
      .filter((item): item is UnifiedContentItem => item !== null);

    const seedProfilesForRanking =
      normalizedSeedProfiles.length > 0
        ? normalizedSeedProfiles
        : watchHistory
            .slice(0, MAX_SEEDS)
            .map((item) =>
              normalizeTmdbItem(
                {
                  id: item.content_id,
                  title: item.title,
                  name: item.title,
                  overview: "",
                  genre_ids: item.genres,
                  original_language: item.language,
                  release_date: item.content_type === "movie" ? "2000-01-01" : undefined,
                  first_air_date: item.content_type === "tv" ? "2000-01-01" : undefined,
                  vote_average: 0,
                  vote_count: 0,
                  popularity: 0,
                  _content_type: item.content_type,
                },
                {
                  typeHint: item.content_type,
                  sourceTag: "seed-history-fallback",
                  useCache: false,
                },
              ),
            )
            .filter((entry): entry is UnifiedContentItem => entry !== null);

    const creatorScoreMap = new Map<number, number>();
    seedProfilesForRanking.forEach((seedItem) => {
      const prioritizedPeople = [...seedItem.directors, ...seedItem.creators].slice(0, 4);

      prioritizedPeople.forEach((person, index) => {
        const score = Math.max(1, 5 - index);
        creatorScoreMap.set(person.id, (creatorScoreMap.get(person.id) || 0) + score);
      });
    });

    const creatorDirectorIds = Array.from(creatorScoreMap.entries())
      .sort(([, a], [, b]) => b - a)
      .slice(0, 2)
      .map(([personId]) => personId);

    seedProfilesForRanking.forEach((seedItem, index) => {
      addLanguageWeight(
        languageScores,
        seedItem.originalLanguage,
        (seedSignals[index]?.weight || 1) * 1.1,
      );
    });

    const prioritizedLanguages = selectTopLanguages(languageScores, 3);
    const explorationLanguages = getExplorationLanguages(
      prioritizedLanguages,
      CROSS_LANGUAGE_LIMIT,
    );
    const baseDiscoveryLanguages = Array.from(
      new Set([...prioritizedLanguages, ...explorationLanguages]),
    );
    const discoveryLanguages = Array.from(
      new Set(
        requestLanguageFilter
          ? [requestLanguageFilter, ...baseDiscoveryLanguages]
          : baseDiscoveryLanguages,
      ),
    ).slice(0, LANGUAGE_DISCOVERY_LIMIT);

    const peopleMovieResults = await Promise.all(
      creatorDirectorIds.map((personId) =>
        safe(
          discoverServerMovies({
            with_people: personId.toString(),
            sort_by: "popularity.desc",
            "vote_count.gte": 120,
            page: 1,
          }),
        ),
      ),
    );

    const peopleTVResults = await Promise.all(
      creatorDirectorIds.map((personId) =>
        safe(
          discoverServerTVShows({
            with_people: personId.toString(),
            sort_by: "popularity.desc",
            "vote_count.gte": 80,
            page: 1,
          }),
        ),
      ),
    );

    const languageMovieResults = await Promise.all(
      discoveryLanguages.map((language, index) =>
        safe(
          discoverServerMovies({
            with_original_language: language,
            with_genres: requestGenreFilter,
            sort_by: index === 0 ? "popularity.desc" : "vote_average.desc",
            "vote_count.gte": index === 0 ? 90 : 140,
            page: 1,
          }),
        ),
      ),
    );

    const languageTVResults = await Promise.all(
      discoveryLanguages.map((language, index) =>
        safe(
          discoverServerTVShows({
            with_original_language: language,
            with_genres: requestGenreFilter,
            sort_by: index === 0 ? "popularity.desc" : "vote_average.desc",
            "vote_count.gte": index === 0 ? 70 : 120,
            page: 1,
          }),
        ),
      ),
    );

    const languageGenreSources = discoveryLanguages
      .slice(0, LANGUAGE_GENRE_DISCOVERY_LIMIT)
      .flatMap((language) =>
        topGenres.slice(0, LANGUAGE_GENRE_DISCOVERY_LIMIT).map((genreId) => ({
          language,
          genreId,
        })),
      );

    const languageGenreMovieResults = await Promise.all(
      languageGenreSources.map(({ language, genreId }) =>
        safe(
          discoverServerMovies({
            with_original_language: requestLanguageFilter || language,
            with_genres: requestGenreFilter || genreId.toString(),
            sort_by: "vote_average.desc",
            "vote_count.gte": 60,
            page: 1,
          }),
        ),
      ),
    );

    const languageGenreTVResults = await Promise.all(
      languageGenreSources.map(({ language, genreId }) =>
        safe(
          discoverServerTVShows({
            with_original_language: requestLanguageFilter || language,
            with_genres: requestGenreFilter || genreId.toString(),
            sort_by: "vote_average.desc",
            "vote_count.gte": 50,
            page: 1,
          }),
        ),
      ),
    );

    const candidateUnion = buildCandidateUnion(
      [
        ...similarResults.map((result, index) => ({
          source: `similar:${seedSignals[index]?.type || "unknown"}:${seedSignals[index]?.id || "x"}`,
          items: result?.results,
          typeHint: seedSignals[index]?.type,
        })),
        ...recommendationResults.map((result, index) => ({
          source: `recommendations:${seedSignals[index]?.type || "unknown"}:${seedSignals[index]?.id || "x"}`,
          items: result?.results,
          typeHint: seedSignals[index]?.type,
        })),
        {
          source: "trending:movie:week",
          items: trendingMovies,
          typeHint: "movie" as const,
        },
        {
          source: "trending:tv:week",
          items: trendingTV,
          typeHint: "tv" as const,
        },
        {
          source: "top-rated:movie:p1",
          items: topRatedMovies?.results,
          typeHint: "movie" as const,
        },
        {
          source: "popular:tv:p1",
          items: popularTV?.results,
          typeHint: "tv" as const,
        },
        {
          source: "new-release:movie:now-playing:p1",
          items: nowPlaying?.results,
          typeHint: "movie" as const,
        },
        {
          source: "new-release:movie:upcoming:p1",
          items: upcoming?.results,
          typeHint: "movie" as const,
        },
        ...genreMovieResults.map((result, index) => ({
          source: `discover:movie:genre:${topGenres[Math.floor(index / 2)] || "none"}:p${(index % 2) + 1}`,
          items: result?.results,
          typeHint: "movie" as const,
        })),
        ...genreTVResults.map((result, index) => ({
          source: `discover:tv:genre:${topGenres[Math.floor(index / 2)] || "none"}:p${(index % 2) + 1}`,
          items: result?.results,
          typeHint: "tv" as const,
        })),
        ...languageMovieResults.map((result, index) => ({
          source: `discover:movie:language:${discoveryLanguages[index] || "none"}`,
          items: result?.results,
          typeHint: "movie" as const,
        })),
        ...languageTVResults.map((result, index) => ({
          source: `discover:tv:language:${discoveryLanguages[index] || "none"}`,
          items: result?.results,
          typeHint: "tv" as const,
        })),
        ...languageGenreMovieResults.map((result, index) => ({
          source: `discover:movie:language-genre:${languageGenreSources[index]?.language || "none"}:${languageGenreSources[index]?.genreId || "none"}`,
          items: result?.results,
          typeHint: "movie" as const,
        })),
        ...languageGenreTVResults.map((result, index) => ({
          source: `discover:tv:language-genre:${languageGenreSources[index]?.language || "none"}:${languageGenreSources[index]?.genreId || "none"}`,
          items: result?.results,
          typeHint: "tv" as const,
        })),
        ...peopleMovieResults.map((result, index) => ({
          source: `people:movie:${creatorDirectorIds[index] || "none"}`,
          items: result?.results,
          typeHint: "movie" as const,
        })),
        ...peopleTVResults.map((result, index) => ({
          source: `people:tv:${creatorDirectorIds[index] || "none"}`,
          items: result?.results,
          typeHint: "tv" as const,
        })),
      ],
      MAX_CANDIDATES,
    );

    const requestFilteredCandidates = filterCandidatesForRequestContext(
      candidateUnion.items,
      requestContext,
    );

    const enrichedCandidates = await withTimeout(
      enrichCandidatesWithKeywords(requestFilteredCandidates, {
        fetchMovieKeywords: (id) =>
          safe(getServerMovieKeywords(id)).then((value) => value || []),
        fetchTVKeywords: (id) =>
          safe(getServerTVShowKeywords(id)).then((value) => value || []),
        limit: KEYWORD_ENRICHMENT_LIMIT,
        deadlineMs: METADATA_ENRICHMENT_TIMEOUT_MS,
      }),
      METADATA_ENRICHMENT_TIMEOUT_MS,
    ).catch(() => requestFilteredCandidates);

    const seenIds = new Set<string>();

    watchHistory.forEach((item) => {
      seenIds.add(getContentKey(item.content_type, item.content_id));
    });

    likedItems.forEach((item) => {
      seenIds.add(getContentKey(item.content_type, item.content_id));
    });

    watchlistItems.forEach((item) => {
      seenIds.add(getContentKey(item.content_type, item.content_id));
    });

    feedbackItems.forEach((item) => {
      if (item.feedback_type === "skip") {
        seenIds.add(getContentKey(item.content_type, item.content_id));
      }
    });

    requestContext.displayedKeys.forEach((key) => seenIds.add(key));

    const positiveKeys = Array.from(
      new Set([
        ...likedItems.map((item) => getContentKey(item.content_type, item.content_id)),
        ...feedbackItems
          .filter((item) => item.feedback_type !== "skip")
          .map((item) => getContentKey(item.content_type, item.content_id)),
        ...watchlistItems.map((item) => getContentKey(item.content_type, item.content_id)),
      ]),
    );

    const collaborativeBoosts =
      (await withTimeout(
        buildCollaborativeBoosts(db, {
          userId: user.id,
          positiveKeys,
          excludedKeys: seenIds,
        }),
        COLLABORATIVE_BOOST_TIMEOUT_MS,
      ).catch(() => ({} as Record<string, number>))) || {};

    const negativeGenreIds = Array.from(
      new Set(
        feedbackItems
          .filter((item) => item.feedback_type === "skip")
          .flatMap((item) => item.genres),
      ),
    );

    const rankedRecommendations = getRecommendations(
      seedProfilesForRanking,
      enrichedCandidates,
      {
        seedWeights,
        seenIds,
        preferredLanguages: prioritizedLanguages,
        preferredGenres: preferences.preferred_genres,
        negativeGenreIds,
        dominantLanguage: prioritizedLanguages[0] || null,
        popularityMedian: candidateUnion.popularityMedian,
        maxCandidates: MAX_CANDIDATES,
        diversificationTopN: DIVERSIFICATION_TOP_N,
        sourceBoosts: SOURCE_BOOSTS,
        collaborativeBoosts,
      },
    );

        const targetCount = hasStrongSignals ? 220 : hasPersonalizationData ? 180 : 150;
        const cappedRecommendations = rankedRecommendations.slice(0, targetCount);

    const items = cappedRecommendations.map((entry) => toDisplayItem(entry.item));

    const explanationById: Record<string, RecommendationExplanation> = {};
    cappedRecommendations.forEach((entry) => {
      explanationById[getContentKey(entry.item.type, entry.item.id)] = {
        reasons: entry.reasons.slice(0, 3),
        score: entry.score,
        scoreBreakdown: entry.scoreBreakdown,
        seedTitle: entry.seedTitle,
      };
    });

        const payload: RecommendationsPayload = {
          items,
          isPersonalized:
            hasPersonalizationData && (hasStrongSignals || hasExplicitPreferences) && items.length > 0,
          explanationById,
        };

        return payload;
      })(),
      BUILD_TIMEOUT_MS,
    );

    await writeCachedPayload(user.id, requestRevision, payload);
    return res.status(200).json({ data: payload });
  } catch (error) {
    console.error("Recommendations handler error:", error);
    emitSecurityEvent({
      type: "recommendations_error",
      outcome: "error",
      route: "user_recommendations",
      reason: "build_or_dependency_error",
      req,
      userId: user.id,
    });
    const fallbackPayload = requestRevision
      ? await readLatestUserPayload(user.id, requestRevision, "stale")
      : null;
    if (fallbackPayload) {
      res.setHeader("X-Recommendations-Fallback", "stale-cache");
      return res.status(200).json({ data: fallbackPayload });
    }
    return res.status(500).json({ error: "Internal server error" });
  }
}
