export type WatchCatalogProvider = "hdhub" | "4khdhub" | "moviesmod" | "bollyflix" | "uhdmovies" | "moviesdrive" | "movies4u" | "rogmovies";

export type SourceMediaType = "movie" | "tv";

export interface WatchSearchScope {
  season: number;
  episode?: number;
}

export interface WatchSourceIdentity {
  contentId: number;
  contentType: SourceMediaType;
}

export interface DirectMediaSource {
  url: string;
  format: "mp4" | "webm" | "mkv" | "hls";
  referrerPolicy?: "no-referrer";
  // Validated provider playlist metadata; media still loads from its public CDN.
  hlsPlaylist?: string;
  // `url` is a public playlist of plain MPEG-TS that a browser's native HLS
  // player can open by itself when hls.js (Media Source Extensions) is unavailable.
  nativePlayback?: true;
  captions?: { url: string; language: string; label: string }[];
  // Set only after a provider adapter checks the file identity and media bytes.
  mediaVerified?: true;
  playerUrl?: string;
  expiresAt?: string;
  label: string;
}

export interface ResolvedDownload {
  url: string;
  filename: string;
  sizeBytes: number | null;
  contentType: string;
  checkedAt: string;
  expiresAt: string | null;
}

export interface WatchSourceLink {
  id: string;
  label: string;
  url: string;
  host: string;
  kind: "download" | "watch" | "collection";
  // A player page is never presented as a verified direct media stream.
  verification: "unverified";
  releaseYear?: number | null;
  quality: string | null;
  resolution: number | null;
  codec: "H.264" | "HEVC" | "AV1" | null;
  bitDepth: number | null;
  size: string | null;
  formats: string[];
  languages: string[];
  scope: "movie" | "season" | "episode" | "episode-range" | "series";
  season: number | null;
  episode: number | null;
  episodeEnd: number | null;
}

export interface ParsedSourcePage {
  title: string;
  year: number | null;
  mediaType: SourceMediaType;
  imdbId: string | null;
  season: number | null;
  links: WatchSourceLink[];
}

export interface SourceContentMatch {
  tmdbId: number;
  mediaType: SourceMediaType;
  method: "imdb" | "title-year";
}

export interface ContentWatchSources {
  contentId: number;
  contentType: SourceMediaType;
  sources: Array<{
    provider: WatchCatalogProvider;
    sourcePage: string;
    title: string;
    checkedAt: string | null;
    links: WatchSourceLink[];
  }>;
}

export interface FetchContentSourcesResult {
  status: "imported" | "partial" | "not_found" | "busy";
  content: ContentWatchSources;
  importedPages: number;
  errors: number;
  /** Served from a recent complete search instead of crawling catalogs again. */
  cached?: boolean;
  searchedAt?: string;
  /** Catalogs left out because their recent searches all failed. */
  skipped?: string[];
}

export type SourceSearchEvent =
  | { type: "content"; content: ContentWatchSources }
  | { type: "progress"; message: string; completed?: number; total?: number }
  | { type: "complete"; result: FetchContentSourcesResult }
  | { type: "error"; message: string };

/** Streamed link-check results: one line per link as it settles, then "done". */
export type WatchCheckEvent = { type: "check"; check: WatchLinkCheck } | { type: "done" };

/** Evidence from a bounded file or stream check, never from an HTML status alone. */
export interface WatchLinkCheck {
  linkId: string;
  url: string;
  available: boolean;
  failure?: "rate_limited" | "timeout" | "expired" | "unavailable";
  watchUrl?: string;
  playable?: boolean;
  /** Short-lived verified sources from the current check, when small enough to send inline. */
  playbackSources?: DirectMediaSource[];
  checkedAt: string;
  validUntil: string;
  downloads: ResolvedDownload[];
}
