import "server-only";
import { runtimeSettings } from "@/backend/providers/core/settings";
import type { ContentWatchSources, FetchContentSourcesResult, SourceMediaType, SourceSearchEvent, WatchSearchScope } from "@/shared/types/watchSources";
import { catalogProviders } from "@/backend/providers/core/catalogs";
import { runProviders } from "@/backend/providers/core/engine";
import { getImporterConfig } from "./config";
import { recentSearch, recordCatalogOutcome, rememberSearch, searchCacheKey, skippedCatalogs } from "./cacheStore";
import { lookupContentSources } from "./store";

/** Catalog failures are isolated; only persisted, identity-matched pages are emitted. */
export async function searchContentSources(
  id: number, type: SourceMediaType, config = getImporterConfig(),
  onEvent: (event: SourceSearchEvent) => void = () => {}, signal?: AbortSignal, scope?: WatchSearchScope, force = false,
): Promise<FetchContentSourcesResult> {
  // A recent complete search stands in for crawling every catalog again; "Search again" forces one.
  const settings = await runtimeSettings();
  const cacheKey = searchCacheKey(id, type, scope) + (settings.revision ? `:providers-${settings.revision}` : "");
  const recent = force ? null : await recentSearch(cacheKey);
  if (recent) {
    const saved = await lookupContentSources(id, type, scope?.season, scope?.episode).catch(() => null);
    // A marker that promised links but finds none saved (pages purged) falls through to a real search.
    if (saved && (saved.sources.length || !recent.found)) {
      onEvent({ type: "content", content: saved });
      return { content: saved, importedPages: 0, errors: 0, status: saved.sources.length ? "imported" : "not_found", cached: true,
        searchedAt: recent.searchedAt.toISOString() };
    }
  }
  const sources = new Map<string, ContentWatchSources["sources"][number]>();
  const content = (): ContentWatchSources => ({ contentId: id, contentType: type, sources: [...sources.values()] });
  const emit = (event: SourceSearchEvent) => {
    if (event.type === "content") {
      let changed = false;
      event.content.sources.forEach((source) => {
        const previous = sources.get(source.sourcePage);
        if (!previous || (previous.checkedAt !== source.checkedAt && (!previous.checkedAt || Date.parse(source.checkedAt || "") > Date.parse(previous.checkedAt)))) {
          changed = true;
          sources.set(source.sourcePage, source);
        }
      });
      if (changed) onEvent({ type: "content", content: content() });
    } else onEvent(event);
  };
  const configured = catalogProviders(config, type, settings);
  // Catalogs that failed their last few searches are skipped for a while, so one
  // dead site cannot hold every search open; "Search again" still tries them all.
  const skipped = force ? new Set<string>() : await skippedCatalogs(configured.map(provider => provider.id));
  const catalogs = configured.filter((catalog) => !skipped.has(catalog.id));
  let completed = 0;
  const report = () => onEvent({ type: "progress", message: scope?.episode !== undefined ? "Searching for this episode…" : scope ? "Searching for this season…" : "Searching catalogs…", completed, total: catalogs.length });
  report();
  const results = await runProviders(catalogs, { contentId: id, contentType: type, emit, shared: { signal, scope } },
    signal ?? new AbortController().signal, (provider, outcome) => {
      if (signal?.aborted) return;
      if (outcome.status === "fulfilled") {
        const result = outcome.value;
        emit({ type: "content", content: result.content });
        void recordCatalogOutcome(provider, !(result.importedPages === 0 && result.errors > 0));
      } else void recordCatalogOutcome(provider, false);
      completed++;
      report();
    });
  let importedPages = 0, errors = 0, busy = false;
  for (const result of results) {
    if (result.status === "rejected") { errors++; continue; }
    importedPages += result.value.importedPages;
    errors += result.value.errors;
    busy ||= result.value.status === "busy";
  }
  const status = errors || (!importedPages && !sources.size && skipped.size > 0) ? "partial" : busy ? "busy" : importedPages ? "imported" : "not_found";
  // Only a search that reached every catalog may stand in for the next one.
  if (!signal?.aborted && !skipped.size && (status === "imported" || status === "not_found")) await rememberSearch(cacheKey, sources.size > 0);
  return { content: content(), importedPages, errors, status, ...(skipped.size ? { skipped: [...skipped] } : {}) };
}
