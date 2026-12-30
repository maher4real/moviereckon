import type { VercelRequest } from "@/backend/api/lib/http";
import {
  type ContentType,
  type FeedbackType,
  type RecommendationRequestContext,
  type WatchHistoryItem,
  type LikedItem,
  type WatchlistItem,
  type FeedbackItem,
  type UserPreferences,
} from "./model";

function toContentType(value: unknown): ContentType | null {
  if (value === "movie" || value === "tv") return value;
  return null;
}

function toFeedbackType(value: unknown): FeedbackType | null {
  if (
    value === "give_it_a_go" ||
    value === "one_time_watch" ||
    value === "must_watch" ||
    value === "skip"
  ) {
    return value;
  }
  return null;
}

export function toPositiveInteger(value: unknown): number | null {
  const numeric = Number(value);
  if (!Number.isInteger(numeric) || numeric <= 0) return null;
  return numeric;
}

function toTrimmedString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.trim() || fallback : fallback;
}

export function normalizeLanguageCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return /^[a-z]{2,3}$/.test(normalized) ? normalized : null;
}

function getUrl(req: VercelRequest): URL {
  const host =
    typeof req.headers.host === "string" ? req.headers.host : "localhost";
  return new URL(req.url || "/api/user/recommendations", `http://${host}`);
}

function parseKeyList(searchParams: URLSearchParams, name: string): string[] {
  const values = searchParams.getAll(name).flatMap((value) => value.split(","));
  return Array.from(
    new Set(
      values
        .map((value) => value.trim())
        .filter((value) => /^(movie|tv)_\d+$/.test(value)),
    ),
  ).slice(0, 160);
}

export function parseRecommendationRequest(req: VercelRequest): RecommendationRequestContext {
  const searchParams = getUrl(req).searchParams;
  const mode =
    searchParams.get("mode") === "more-like-this" ? "more-like-this" : "feed";
  const contentTypeParam = searchParams.get("content_type");
  const contentType =
    contentTypeParam === "movie" || contentTypeParam === "tv"
      ? contentTypeParam
      : "all";

  return {
    mode,
    seedKeys: parseKeyList(searchParams, "seed"),
    displayedKeys: parseKeyList(searchParams, "exclude"),
    genreId: toPositiveInteger(searchParams.get("genre")),
    language: normalizeLanguageCode(searchParams.get("language")),
    contentType,
  };
}

function toGenreList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<number>();
  value.forEach((entry) => {
    const genreId = toPositiveInteger(entry);
    if (genreId) unique.add(genreId);
  });
  return Array.from(unique).slice(0, 24);
}

function toLanguageList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const unique = new Set<string>();
  value.forEach((entry) => {
    const normalized = normalizeLanguageCode(entry);
    if (normalized) {
      unique.add(normalized);
    }
  });

  return Array.from(unique).slice(0, 10);
}

export function toWatchHistory(items: unknown[]): WatchHistoryItem[] {
  return items
    .map((item) => {
      const doc = (item || {}) as Record<string, unknown>;
      const contentId = toPositiveInteger(doc.content_id);
      const contentType = toContentType(doc.content_type);
      if (!contentId || !contentType) return null;

      return {
        content_id: contentId,
        content_type: contentType,
        title: toTrimmedString(doc.title, "Untitled"),
        genres: toGenreList(doc.genres),
        language: toTrimmedString(doc.language, "en"),
        watched_at: toTrimmedString(doc.watched_at, new Date(0).toISOString()),
      } satisfies WatchHistoryItem;
    })
    .filter((item): item is WatchHistoryItem => item !== null)
    .sort((a, b) => b.watched_at.localeCompare(a.watched_at));
}

export function toLikedItems(items: unknown[]): LikedItem[] {
  return items
    .map((item) => {
      const doc = (item || {}) as Record<string, unknown>;
      const contentId = toPositiveInteger(doc.content_id);
      const contentType = toContentType(doc.content_type);
      if (!contentId || !contentType) return null;

      return {
        content_id: contentId,
        content_type: contentType,
        title: toTrimmedString(doc.title, "Untitled"),
        liked_at: toTrimmedString(doc.liked_at, new Date(0).toISOString()),
      } satisfies LikedItem;
    })
    .filter((item): item is LikedItem => item !== null)
    .sort((a, b) => b.liked_at.localeCompare(a.liked_at));
}

export function toWatchlistItems(items: unknown[]): WatchlistItem[] {
  return items
    .map((item) => {
      const doc = (item || {}) as Record<string, unknown>;
      const contentId = toPositiveInteger(doc.content_id);
      const contentType = toContentType(doc.content_type);
      if (!contentId || !contentType) return null;

      return {
        content_id: contentId,
        content_type: contentType,
        title: toTrimmedString(doc.title, "Untitled"),
        added_at: toTrimmedString(doc.added_at, new Date(0).toISOString()),
      } satisfies WatchlistItem;
    })
    .filter((item): item is WatchlistItem => item !== null)
    .sort((a, b) => b.added_at.localeCompare(a.added_at));
}

export function toFeedbackItems(items: unknown[]): FeedbackItem[] {
  return items
    .map((item) => {
      const doc = (item || {}) as Record<string, unknown>;
      const contentId = toPositiveInteger(doc.content_id);
      const contentType = toContentType(doc.content_type);
      const feedbackType = toFeedbackType(doc.feedback_type);
      if (!contentId || !contentType || !feedbackType) return null;

      return {
        content_id: contentId,
        content_type: contentType,
        feedback_type: feedbackType,
        title: toTrimmedString(doc.title, "Untitled"),
        genres: toGenreList(doc.genres),
      } satisfies FeedbackItem;
    })
    .filter((item): item is FeedbackItem => item !== null);
}

export function toPreferences(value: unknown): UserPreferences {
  const doc = (value || {}) as Record<string, unknown>;
  return {
    preferred_languages: toLanguageList(doc.preferred_languages),
    preferred_genres: toGenreList(doc.preferred_genres),
    inferred_languages: toLanguageList(doc.inferred_languages),
    inferred_genres: toGenreList(doc.inferred_genres),
  };
}

function getLatest<T>(items: T[], resolver: (item: T) => string | undefined): string {
  if (!items.length) return "";
  const value = resolver(items[0]);
  return typeof value === "string" ? value : "";
}

function toSeedSlice(values: string[]): string {
  return values.slice(0, 6).join(",");
}

export function buildRecommendationRevision(
  watchHistory: WatchHistoryItem[],
  likedItems: LikedItem[],
  watchlistItems: WatchlistItem[],
  feedbackItems: FeedbackItem[],
  preferences: UserPreferences,
): string {
  const watchSlice = toSeedSlice(
    watchHistory.map((item) => `${item.content_type}:${item.content_id}:${item.watched_at}`),
  );
  const likedSlice = toSeedSlice(
    likedItems.map((item) => `${item.content_type}:${item.content_id}:${item.liked_at}`),
  );
  const watchlistSlice = toSeedSlice(
    watchlistItems.map((item) => `${item.content_type}:${item.content_id}:${item.added_at}`),
  );
  const feedbackSlice = toSeedSlice(
    feedbackItems.map(
      (item) => `${item.content_type}:${item.content_id}:${item.feedback_type}`,
    ),
  );
  const languagePrefs = [...preferences.preferred_languages].sort().join(",");
  const genrePrefs = [...preferences.preferred_genres].sort((a, b) => a - b).join(",");
  const inferredLanguagePrefs = [...preferences.inferred_languages].sort().join(",");
  const inferredGenrePrefs = [...preferences.inferred_genres].sort((a, b) => a - b).join(",");

  return [
    `w:${watchHistory.length}:${getLatest(watchHistory, (item) => item.watched_at)}:${watchSlice}`,
    `l:${likedItems.length}:${getLatest(likedItems, (item) => item.liked_at)}:${likedSlice}`,
    `wl:${watchlistItems.length}:${getLatest(watchlistItems, (item) => item.added_at)}:${watchlistSlice}`,
    `f:${feedbackItems.length}:${feedbackSlice}`,
    `lang:${languagePrefs}`,
    `g:${genrePrefs}`,
    `ilang:${inferredLanguagePrefs}`,
    `ig:${inferredGenrePrefs}`,
  ].join("|");
}
