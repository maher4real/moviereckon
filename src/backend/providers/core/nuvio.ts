import "server-only";
import type { SourceMediaType, WatchCatalogProvider } from "@/shared/types/watchSources";
import { defaults } from "./settings";

// Only local implementations can be registered. A manifest cannot supply code or origins.
const adapters = new Map<string, WatchCatalogProvider | "directory">([
  ["hdhub4u", "hdhub"], ["4khdhub", "4khdhub"], ["moviesmod", "moviesmod"],
  ["uhdmovies", "uhdmovies"], ["moviesdrive", "moviesdrive"], ["movies4u", "movies4u"],
  ["dahmermovies", "directory"],
]);

export function nuvioAdapters(type: SourceMediaType, repository?: string, settings = defaults()) {
  const supported = new Set<WatchCatalogProvider | "directory">();
  for (const repo of settings.repos) {
    if (!repo.enabled || (repository && repo.name !== repository)) continue;
    for (const entry of repo.scrapers) {
      const adapter = adapters.get(entry.id);
      if (adapter && entry.enabled && entry.supportedTypes.includes(type)) supported.add(adapter);
    }
  }
  return supported;
}

// DahmerMovies uses distinct directory naming rules for movies and shows.
export function directoryAliases(titles: string[], type: SourceMediaType) {
  return [...new Set([...titles, ...titles.map(title => title.replaceAll(":", type === "movie" ? "" : " -"))])];
}

// Yoru MoviesMod uses an IMDb search with a season suffix. Only a search
// path comes from the adapter. The existing catalog policy owns the origin.
export function moviesModSearch(imdbId: string | null, title: string, season?: number) {
  const query = imdbId && /^tt\d{5,10}$/.test(imdbId) ? imdbId : title.trim();
  if (!query || query === "." || query === ".." || /[/\\]/.test(query)) return null;
  return "/search/" + encodeURIComponent(season === undefined ? query : `${query} ${season}`);
}
