import { isMovies4uPost } from "@/backend/providers/catalogs/movies4uPath";
import "server-only";
import type { WatchCatalogProvider } from "@/shared/types/watchSources";
import { publicLink } from "./parser";
import { catalogOriginAllowed } from "@/backend/providers/catalogs/catalogDomains";

export interface ImporterConfig {
  baseUrl: string;
  provider?: WatchCatalogProvider;
  yoru?: boolean;
  batchSize: number;
  concurrency: number;
  discoveryPages: number;
  refreshHours: number;
  budgetMs: number;
}

function integer(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

export function getImporterConfig(): ImporterConfig {
  const value = process.env.HDHUB_BASE_URL || "https://new8.hdhub4u.cl";
  const base = publicLink(value, value);
  if (!base || base.protocol !== "https:" || base.search || base.hash || base.pathname !== "/") {
    throw new Error("HDHUB_BASE_URL must be a public HTTPS origin");
  }
  return {
    baseUrl: base.origin,
    batchSize: integer("WATCH_IMPORT_BATCH_SIZE", 20, 1, 100),
    concurrency: integer("WATCH_IMPORT_CONCURRENCY", 3, 1, 5),
    discoveryPages: integer("WATCH_IMPORT_DISCOVERY_PAGES", 2, 1, 10),
    refreshHours: integer("WATCH_IMPORT_REFRESH_HOURS", 24, 1, 168),
    budgetMs: 210_000,
  };
}

export function sourcePageUrl(value: string, config: ImporterConfig): string {
  const url = publicLink(value, config.baseUrl);
  if (url && catalogOriginAllowed(config, url.origin)) {
    url.host = new URL(config.baseUrl).host;
  }
  if (!url || url.origin !== config.baseUrl || url.search || url.hash ||
      !(config.provider === "movies4u" ? isMovies4uPost(url.pathname) : /^\/[^/]+\/$/.test(url.pathname))) throw new Error("Source page must be on the configured catalog origin with a single post path");
  return url.href;
}

/** Independent catalogs use separate queue identities and leases. */
export function getCatalogConfigs(config = getImporterConfig()): ImporterConfig[] {
  const catalogs: ImporterConfig[] = [config];
  const additional = [
    { provider: "4khdhub", key: "4KHDHUB", origin: "https://4khdhub.one" },
    { provider: "moviesmod", key: "MOVIESMOD", origin: "https://moviesmod.uk.com" },
    { provider: "bollyflix", key: "BOLLYFLIX", origin: "https://bollyflix.co.za" },
    { provider: "uhdmovies", key: "UHDMOVIES", origin: "https://uhdmovies.us.org" },
    { provider: "movies4u", key: "MOVIES4U", origin: "https://movies4u.one" },
    { provider: "rogmovies", key: "ROGMOVIES", origin: "https://rogmovies.im" },
    { provider: "moviesdrive", key: "MOVIESDRIVE", origin: "https://new1.moviesdrive.cyou" },
  ] as const;
  for (const { provider, key, origin } of additional) {
    if (process.env[`WATCH_${key}_ENABLED`] === "false") continue;
    const originKey = provider === "4khdhub" ? "FOUR_KHDHUB_BASE_URL" : `${key}_BASE_URL`;
    const value = process.env[originKey] || origin;
    const base = publicLink(value, value);
    if (!base || base.protocol !== "https:" || base.search || base.hash || base.pathname !== "/") {
      throw new Error(`${originKey} must be a public HTTPS origin`);
    }
    catalogs.push({ ...config, provider, baseUrl: base.origin });
  }
  return catalogs;
}
