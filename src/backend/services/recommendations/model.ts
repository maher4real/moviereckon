import type { Movie, TVShow } from "@/shared/types/tmdb";
import type { RecommendationReason, ScoreBreakdown } from "@/shared/lib/recommendation";

export type ContentType = "movie" | "tv";
export type FeedbackType = "give_it_a_go" | "one_time_watch" | "must_watch" | "skip";
type RecommendationMode = "feed" | "more-like-this";

export interface RecommendationRequestContext {
  mode: RecommendationMode;
  seedKeys: string[];
  displayedKeys: string[];
  genreId: number | null;
  language: string | null;
  contentType: ContentType | "all";
}

export interface WatchHistoryItem {
  content_id: number;
  content_type: ContentType;
  title: string;
  genres: number[];
  language: string;
  watched_at: string;
}

export interface LikedItem {
  content_id: number;
  content_type: ContentType;
  title: string;
  liked_at: string;
}

export interface WatchlistItem {
  content_id: number;
  content_type: ContentType;
  title: string;
  added_at: string;
}

export interface FeedbackItem {
  content_id: number;
  content_type: ContentType;
  feedback_type: FeedbackType;
  title: string;
  genres: number[];
}

export interface UserPreferences {
  preferred_languages: string[];
  preferred_genres: number[];
  inferred_languages: string[];
  inferred_genres: number[];
}

export interface SeedSignal {
  id: number;
  type: ContentType;
  title: string;
  weight: number;
}

export interface RecommendationExplanation {
  reasons: RecommendationReason[];
  score: number;
  scoreBreakdown: ScoreBreakdown;
  seedTitle: string | null;
}

export interface RecommendationsPayload {
  items: (Movie | TVShow)[];
  isPersonalized: boolean;
  explanationById: Record<string, RecommendationExplanation>;
}

export interface TMDBListPayload {
  results?: unknown[];
}
