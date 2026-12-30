import "server-only";
import { defaults } from "./settings";
import type { FetchContentSourcesResult, SourceSearchEvent, WatchSourceIdentity } from "@/shared/types/watchSources";
import { getCatalogConfigs, type ImporterConfig } from "@/backend/services/watch/config";
import { fetchContentSources, type SearchLookups } from "@/backend/services/watch/contentImport";
import type { WatchProvider } from "./engine";
import { moviesModSearch, nuvioAdapters } from "./nuvio";

interface CatalogQuery extends WatchSourceIdentity {
  shared: SearchLookups;
  emit(event: SourceSearchEvent): void;
}

export function catalogProviders(config: ImporterConfig, type: CatalogQuery["contentType"], settings = defaults()):
  WatchProvider<CatalogQuery, FetchContentSourcesResult>[] {
  const plugins = nuvioAdapters(type, undefined, settings);
  const yoru = nuvioAdapters(type, "yoru", settings);
  return getCatalogConfigs(config).map(catalog => {
    const id = catalog.provider ?? "hdhub";
    const extraSearch = id === "moviesmod" && plugins.has(id) ? moviesModSearch : undefined;
    return {
      id, kind: plugins.has(id) ? "nuvio" : "catalog",
      search: ({ contentId, contentType, emit, shared }) =>
        fetchContentSources(contentId, contentType, undefined, { ...catalog, yoru: yoru.has(id) }, undefined, emit, shared, extraSearch),
    };
  });
}
