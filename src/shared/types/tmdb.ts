export interface Movie {
  id: number;
  title: string;
  original_title: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  release_date: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  genre_ids: number[];
  original_language: string;
  adult: boolean;
  video: boolean;
}

export interface TVShow {
  id: number;
  name: string;
  original_name: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  first_air_date: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  genre_ids: number[];
  original_language: string;
  origin_country: string[];
}

export interface PersonSearchResult {
  id: number;
  media_type: "person";
  name: string;
  profile_path: string | null;
  known_for_department?: string;
  popularity?: number;
  adult?: boolean;
  gender?: number;
  known_for?: Array<{
    id: number;
    media_type?: "movie" | "tv";
    title?: string;
    name?: string;
  }>;
}

export type MultiSearchResult =
  | (Movie & { media_type?: "movie" })
  | (TVShow & { media_type?: "tv" })
  | PersonSearchResult;

export interface MovieDetails extends Movie {
  runtime: number;
  genres: { id: number; name: string }[];
  production_countries: { iso_3166_1: string; name: string }[];
  status: string;
  tagline: string;
  budget: number;
  revenue: number;
  imdb_id: string;
  homepage: string;
}

export interface TVShowDetails extends TVShow {
  episode_run_time: number[];
  genres: { id: number; name: string }[];
  number_of_episodes: number;
  number_of_seasons: number;
  seasons: Season[];
  status: string;
  tagline: string;
  type: string;
  created_by: { id: number; name: string; profile_path: string | null }[];
}

export interface Season {
  id: number;
  name: string;
  season_number: number;
  episode_count: number;
  air_date: string | null;
  poster_path: string | null;
  overview: string;
}

export interface Episode {
  id: number;
  name: string;
  overview: string;
  episode_number: number;
  season_number: number;
  air_date: string | null;
  still_path: string | null;
  runtime: number | null;
  vote_average: number;
}

export interface SeasonDetails {
  id: number;
  name: string;
  season_number: number;
  episodes: Episode[];
  air_date: string | null;
  poster_path: string | null;
  overview: string;
}

export interface Cast {
  id: number;
  name: string;
  character: string;
  profile_path: string | null;
  order: number;
}

export interface CrewMember {
  id: number;
  name: string;
  job: string;
  department: string;
  profile_path: string | null;
  credit_id: string;
}

export interface MovieKeyword {
  id: number;
  name: string;
}

export interface MovieReleaseDate {
  certification: string;
  iso_639_1: string;
  release_date: string;
  type: number;
}

export interface MovieReleaseDatesResult {
  iso_3166_1: string;
  release_dates: MovieReleaseDate[];
}

export interface MovieReleaseDatesResponse {
  id: number;
  results: MovieReleaseDatesResult[];
}

export interface MovieKeywordsResponse {
  id: number;
  keywords: MovieKeyword[];
}

export interface TVKeywordsResponse {
  id: number;
  results: MovieKeyword[];
}

export interface TMDBCreditsResponse {
  cast: Cast[];
  crew: CrewMember[];
}

export interface PersonDetails {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  place_of_birth: string | null;
  known_for_department: string;
  also_known_as: string[];
  gender: number;
  homepage: string | null;
  imdb_id: string | null;
  profile_path: string | null;
  popularity: number;
  adult: boolean;
}

export type PersonCreditMediaType = "movie" | "tv";

export interface PersonCombinedCastCredit {
  id: number;
  credit_id: string;
  media_type: PersonCreditMediaType;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  character?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
}

export interface PersonCombinedCrewCredit {
  id: number;
  credit_id: string;
  media_type: PersonCreditMediaType;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview: string;
  poster_path: string | null;
  backdrop_path: string | null;
  department?: string;
  job?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
}

export interface PersonCombinedCreditsResponse {
  id: number;
  cast: PersonCombinedCastCredit[];
  crew: PersonCombinedCrewCredit[];
}

export interface EnrichedMovieDetails extends MovieDetails {
  credits?: TMDBCreditsResponse;
  keywords?: MovieKeywordsResponse;
}

export interface EnrichedTVShowDetails extends TVShowDetails {
  credits?: TMDBCreditsResponse;
  keywords?: TVKeywordsResponse;
}

export interface Video {
  id: string;
  key: string;
  name: string;
  site: string;
  type: string;
  official: boolean;
}

export interface Genre {
  id: number;
  name: string;
}

export interface WatchProvider {
  provider_id: number;
  provider_name: string;
  logo_path: string;
  display_priority: number;
}

export interface WatchProviderCatalog {
  results: WatchProvider[];
}

export interface WatchProviders {
  results: {
    [countryCode: string]: {
      link?: string;
      flatrate?: WatchProvider[];
      rent?: WatchProvider[];
      buy?: WatchProvider[];
    };
  };
}

export interface TMDBReview {
  id: string;
  author: string;
  content: string;
  created_at: string;
  updated_at: string;
  url: string;
  author_details?: {
    avatar_path?: string | null;
    rating?: number | null;
    username?: string;
  };
}

export interface TMDBResponse<T> {
  page: number;
  results: T[];
  total_pages: number;
  total_results: number;
}

// Discover with filters
export interface DiscoverFilters {
  page?: number;
  with_genres?: string;
  without_genres?: string;
  with_original_language?: string;
  region?: string;
  with_people?: string;
  with_cast?: string;
  with_crew?: string;
  sort_by?: string;
  with_watch_providers?: string;
  watch_region?: string;
  with_networks?: string;
  "primary_release_date.gte"?: string;
  "primary_release_date.lte"?: string;
  "first_air_date.gte"?: string;
  "first_air_date.lte"?: string;
  "release_date.lte"?: string;
  with_release_type?: string;
  include_null_first_air_dates?: boolean;
  "vote_average.gte"?: string | number;
  "vote_count.gte"?: string | number;
}
