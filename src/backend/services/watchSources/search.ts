import "server-only";
import type { ContentWatchSources, FetchContentSourcesResult, SourceMediaType, SourceSearchEvent } from "@/shared/types/watchSources";
import { getCatalogConfigs, getImporterConfig } from "./config";
import { fetchContentSources } from "./contentImport";

/** Catalog failures are isolated; only persisted, identity-matched pages are emitted. */
export async function searchContentSources(
  id: number, type: SourceMediaType, config = getImporterConfig(),
  onEvent: (event: SourceSearchEvent) => void = () => {}, signal?: AbortSignal,
): Promise<FetchContentSourcesResult> {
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
  const shared = { signal };
  const catalogs = getCatalogConfigs(config);
  let completed = 0;
  const report = () => onEvent({ type: "progress", message: "Searching catalogs…", completed, total: catalogs.length });
  report();
  const results = await Promise.allSettled(catalogs.map(async (catalog) => {
    try {
      const result = await fetchContentSources(id, type, undefined, catalog, undefined, emit, shared);
      emit({ type: "content", content: result.content });
      return result;
    } finally {
      completed++;
      report();
    }
  }));
  let importedPages = 0, errors = 0, busy = false;
  for (const result of results) {
    if (result.status === "rejected") { errors++; continue; }
    importedPages += result.value.importedPages;
    errors += result.value.errors;
    busy ||= result.value.status === "busy";
  }
  return { content: content(), importedPages, errors,
    status: errors ? "partial" : busy ? "busy" : importedPages ? "imported" : "not_found" };
}
