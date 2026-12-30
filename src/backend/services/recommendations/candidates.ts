import type { Movie, TVShow } from "@/shared/types/tmdb";
import { isReleased } from "@/shared/lib/recommendation/feedRanking";
import { getContentKey, type UnifiedContentItem } from "@/shared/lib/recommendation";
import {
  type FeedbackType,
  type RecommendationRequestContext,
  type SeedSignal,
} from "./model";
import {
  normalizeLanguageCode,
} from "./inputs";

const TIME_DECAY_THRESHOLD_DAYS = 7;
const DISCOVERY_LANGUAGE_FALLBACKS = [
  "en",
  "hi",
  "ta",
  "te",
  "ml",
  "kn",
  "ko",
  "ja",
  "es",
  "fr",
] as const;

export const WEIGHTS = {
  LIKED: 1.5,
  WATCHLIST: 1.2,
  WATCHED_RECENT: 1.15,
  WATCHED_OLD: 0.9,
  FEEDBACK_MUST_WATCH: 1.35,
  FEEDBACK_GIVE_IT_A_GO: 1.1,
  FEEDBACK_ONE_TIME: 0.8,
};

export function recencyMultiplier(timestamp: string): number {
  const date = new Date(timestamp).getTime();
  if (!Number.isFinite(date)) return 1;

  const daysAgo = (Date.now() - date) / (24 * 60 * 60 * 1000);
  if (daysAgo <= TIME_DECAY_THRESHOLD_DAYS) return 1;

  return Math.max(0.55, 1 - (daysAgo - TIME_DECAY_THRESHOLD_DAYS) / 45);
}

export function addLanguageWeight(
  languageScores: Record<string, number>,
  language: string | null | undefined,
  weight: number,
): void {
  const normalized = normalizeLanguageCode(language);
  if (!normalized || !Number.isFinite(weight) || weight <= 0) return;
  languageScores[normalized] = (languageScores[normalized] || 0) + weight;
}

export function selectTopLanguages(
  languageScores: Record<string, number>,
  limit: number,
): string[] {
  return Object.entries(languageScores)
    .sort(([, leftWeight], [, rightWeight]) => rightWeight - leftWeight)
    .slice(0, limit)
    .map(([language]) => language);
}

export function getExplorationLanguages(
  prioritizedLanguages: string[],
  limit: number,
): string[] {
  const seen = new Set(prioritizedLanguages.map((language) => language.toLowerCase()));
  const exploration: string[] = [];

  for (const language of DISCOVERY_LANGUAGE_FALLBACKS) {
    if (seen.has(language)) continue;
    seen.add(language);
    exploration.push(language);
    if (exploration.length >= limit) {
      break;
    }
  }

  return exploration;
}

export function filterCandidatesForRequestContext(
  items: UnifiedContentItem[],
  requestContext: RecommendationRequestContext,
): UnifiedContentItem[] {
  const now = Date.now();
  return items.filter((item) => {
    // Upcoming and undated titles cannot be watched yet.
    if (!isReleased(item.releaseDate, now)) return false;
    if (requestContext.contentType !== "all" && item.type !== requestContext.contentType) {
      return false;
    }
    if (requestContext.genreId && !item.genreIds.includes(requestContext.genreId)) {
      return false;
    }
    if (
      requestContext.language &&
      normalizeLanguageCode(item.originalLanguage) !== requestContext.language
    ) {
      return false;
    }
    return true;
  });
}

export function pushSeed(map: Map<string, SeedSignal>, seed: SeedSignal): void {
  const key = getContentKey(seed.type, seed.id);
  const existing = map.get(key);

  if (!existing || seed.weight > existing.weight) {
    map.set(key, seed);
  }
}

export function getFeedbackWeight(type: FeedbackType): number {
  if (type === "must_watch") return WEIGHTS.FEEDBACK_MUST_WATCH;
  if (type === "give_it_a_go") return WEIGHTS.FEEDBACK_GIVE_IT_A_GO;
  return WEIGHTS.FEEDBACK_ONE_TIME;
}

export function toDisplayItem(item: UnifiedContentItem): Movie | TVShow {
  const raw = item.raw;
  if (raw && typeof raw === "object") {
    const source = raw as Record<string, unknown>;
    if (item.type === "movie") {
      if (typeof source.title === "string") {
        return source as unknown as Movie;
      }
    } else if (typeof source.name === "string") {
      return source as unknown as TVShow;
    }
  }

  if (item.type === "movie") {
    return {
      id: item.id,
      title: item.title,
      original_title: item.originalTitle || item.title,
      overview: item.overview,
      poster_path: null,
      backdrop_path: null,
      release_date: item.releaseDate || "",
      vote_average: item.voteAverage,
      vote_count: item.voteCount,
      popularity: item.popularity,
      genre_ids: item.genreIds,
      original_language: item.originalLanguage || "en",
      adult: false,
      video: false,
    };
  }

  return {
    id: item.id,
    name: item.title,
    original_name: item.originalTitle || item.title,
    overview: item.overview,
    poster_path: null,
    backdrop_path: null,
    first_air_date: item.releaseDate || "",
    vote_average: item.voteAverage,
    vote_count: item.voteCount,
    popularity: item.popularity,
    genre_ids: item.genreIds,
    original_language: item.originalLanguage || "en",
    origin_country: [],
  };
}
