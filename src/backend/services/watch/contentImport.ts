import { searchAdditionalCatalog } from "@/backend/providers/catalogs/additionalCatalogs";
import "server-only";
import { yoruCatalogPost } from "@/backend/providers/core/yoruCatalog";
import { getServerMovieDetails, getServerTVShowDetails, getServerTVExternalIds } from "@/backend/providers/tmdb/tmdbServer";
import type { ContentWatchSources, FetchContentSourcesResult, ParsedSourcePage, SourceMediaType, SourceSearchEvent, WatchSearchScope } from "@/shared/types/watchSources";
import { getImporterConfig, sourcePageUrl, type ImporterConfig } from "./config";
import { fetchSourceDocument, type SourceResponse } from "./http";
import { createContentMatcher, type MatchResult } from "./matcher";
import { normalizeSourceTitle } from "./parser";
import { catalogProvider, catalogIndexUrl, discoverCatalogPages, parseCatalogPage } from "@/backend/providers/catalogs/catalogs";
import { discoverArchive } from "./discovery";
import { searchMoviesDrive } from "@/backend/providers/catalogs/moviesDrive";
import { catalogFetcher } from "@/backend/providers/catalogs/catalogDomains";
import { runSourceImport } from "./importer";
import { createSourceRepository, lookupContentSources, type SourceRepository } from "./store";

/** How long a recent-posts snapshot from the scheduled importer stands in for a fetch. */
const RECENT_SNAPSHOT_MS = 50 * 60_000;

interface ContentIdentity {
  year?: number;
  title: string;
  originalTitle: string;
  imdbId: string | null;
}

interface ContentImportDependencies {
  identity: (id: number, type: SourceMediaType) => Promise<ContentIdentity>;
  lookup: typeof lookupContentSources;
  repository: () => Promise<SourceRepository>;
  fetchDocument: typeof fetchSourceDocument;
  match: (page: ParsedSourcePage) => Promise<MatchResult>;
  run: typeof runSourceImport;
  archive: typeof discoverArchive;
}

/** Shared by the catalog workers for one title search. */
export interface SearchLookups {
  scope?: WatchSearchScope;
  signal?: AbortSignal;
  saved?: Promise<ContentWatchSources>;
  identity?: Promise<ContentIdentity>;
}

function pageScopeRank(url: string, scope: WatchSearchScope): number {
  const slug = normalizeSourceTitle(new URL(url).pathname);
  const episodeCode = slug.match(/\bs(\d{1,3})e(\d{1,4})\b/i);
  if (episodeCode) {
    if (Number(episodeCode[1]) !== scope.season) return 0;
    return scope.episode === undefined || Number(episodeCode[2]) === scope.episode ? 4 : 1;
  }
  const seasonCode = slug.match(/\b(?:season |s)(\d{1,3})(?: |$)/i);
  if (!seasonCode) return 2;
  return Number(seasonCode[1]) === scope.season ? 3 : 0;
}

export class SourceSelectionError extends Error {}

async function getContentIdentity(id: number, type: SourceMediaType): Promise<ContentIdentity> {
  if (type === "movie") {
    const movie = await getServerMovieDetails(id, 8_000);
    return { year: Number(movie.release_date?.slice(0, 4)) || undefined, title: movie.title, originalTitle: movie.original_title, imdbId: movie.imdb_id || null };
  }
  const [show, external] = await Promise.all([getServerTVShowDetails(id, 8_000), getServerTVExternalIds(id, 8_000).catch(() => null)]);
  return { year: Number(show.first_air_date?.slice(0, 4)) || undefined, title: show.name, originalTitle: show.original_name, imdbId: external?.imdb_id || null };
}

/** Import only verified candidates for the requested TMDB title; never run a global batch. */
export async function fetchContentSources(
  contentId: number, contentType: SourceMediaType, sourceUrl?: string,
  config: ImporterConfig = getImporterConfig(), dependencies?: ContentImportDependencies,
  onEvent?: (event: SourceSearchEvent) => void, shared: SearchLookups = {},
  extraSearch?: (imdbId: string | null, title: string, season?: number) => string | null,
): Promise<FetchContentSourcesResult> {
  const deps = dependencies || { identity: getContentIdentity, lookup: lookupContentSources,
    repository: () => createSourceRepository(catalogProvider(config)),
    fetchDocument: catalogFetcher(config),
    match: createContentMatcher(), run: runSourceImport, archive: discoverArchive };
  const signal = shared.signal;
  const fetchDocument: typeof fetchSourceDocument = signal ? (url, origin, validators, options) => {
    signal.throwIfAborted();
    return deps.fetchDocument(url, origin, validators, { ...options,
      signal: options?.signal ? AbortSignal.any([signal, options.signal]) : signal });
  } : deps.fetchDocument;
  const started = Date.now();
  const emit = (event: SourceSearchEvent) => { try { onEvent?.(event); } catch { /* disconnected consumer */ } };
  // Saved links are useful even if TMDB or another provider is temporarily down.
  const savedLookup = (shared.saved ??= deps.lookup(contentId, contentType)).then((content) => {
    emit({ type: "content", content });
    return content;
  });
  const identityLookup = (shared.identity ??= deps.identity(contentId, contentType)).then((identity) => ({ identity }), (error: unknown) => ({ error }));
  const [identityResult, saved] = await Promise.all([identityLookup, savedLookup]);
  signal?.throwIfAborted();
  if ("error" in identityResult) throw identityResult.error;
  const identity = identityResult.identity;
  emit({ type: "progress", message: "Finding your next play…" });
  const candidates = new Set<string>();
  let errors = 0;
  let repository: SourceRepository | undefined;
  if (sourceUrl) {
    candidates.add(sourcePageUrl(sourceUrl, config));
  } else {
    saved.sources.filter((source) => !source.provider || source.provider === catalogProvider(config))
      .forEach((source) => candidates.add(sourcePageUrl(new URL(source.sourcePage).pathname, config)));
    const titles = [...new Set([identity.title, identity.originalTitle].map(normalizeSourceTitle).filter(Boolean))];
    const matchesTitle = (url: string) => {
      try {
        const rawPath = decodeURIComponent(new URL(url).pathname);
        const path = config.provider === "movies4u" ? rawPath.replace(/^\/\d+-/, "/").replace(/\.html$/, "") : rawPath;
        const slug = normalizeSourceTitle(["moviesmod", "bollyflix", "uhdmovies", "moviesdrive", "rogmovies"].includes(catalogProvider(config)) ? path.replace(/^\/download-/i, "/") : path);
        return titles.some((title) => slug === title || slug.startsWith(`${title} `));
      } catch { return false; }
    };
    repository = await deps.repository();
    const provider = catalogProvider(config);
    const scope = shared.scope;
    // Season-specific search supplements the normal catalog discovery.
    const scopedSearch = async () => {
      if (!scope || !["hdhub", "4khdhub", "moviesmod", "bollyflix", "uhdmovies"].includes(provider)) return;
      const seasonLabel = scope.season === 0 ? "Specials" : `Season ${scope.season}`;
      const queries = [`${identity.title} ${seasonLabel}`];
      if (scope.episode !== undefined) {
        const episodeCode = `S${String(scope.season).padStart(2, "0")}E${String(scope.episode).padStart(2, "0")}`;
        queries.unshift(`${identity.title} ${episodeCode}`);
      }
      const results = await Promise.allSettled(queries.map(async (query) =>
        fetchDocument(`${config.baseUrl}/?s=${encodeURIComponent(query)}`, config.baseUrl,
          {}, { signal: AbortSignal.timeout(5_000) })));
      for (const result of results) {
        if (result.status === "fulfilled") {
          discoverCatalogPages(result.value.html ?? "", config).filter(matchesTitle).forEach((url) => candidates.add(url));
        }
      }
    };
    const scoped = scopedSearch();
    // Supplemental discovery shares the same origin, title, and page identity checks.
    const extraPath = provider === "4khdhub" && config.yoru && identity.year && process.env.WATCH_NUVIO_RUNTIME !== "false"
      ? "/?s=" + encodeURIComponent(`${identity.title} ${identity.year}`)
      : extraSearch?.(identity.imdbId, identity.title, scope?.season);
    const pluginPost = async (html: string) => {
      const post = await yoruCatalogPost(config, html, { tmdbId: contentId, type: contentType,
        title: identity.title, year: identity.year, imdbId: identity.imdbId, ...scope }, signal);
      if (post && matchesTitle(post)) candidates.add(post);
    };
    const extra = extraPath ? fetchDocument(config.baseUrl + extraPath, config.baseUrl, {},
      { signal: AbortSignal.timeout(5_000) })
      .then(async result => {
        const html = result.html ?? "";
        await pluginPost(html);
        return discoverCatalogPages(html, config).filter(matchesTitle);
      })
      .catch(() => []) : [];

    if (provider === "hdhub") {
      const archive = await deps.archive(config, repository, fetchDocument, Math.min(started + 90_000, started + config.budgetMs - 60_000));
      errors += archive.errors;
      archive.urls.filter(matchesTitle).forEach((url) => candidates.add(url));
    } else if (catalogProvider(config) === "moviesdrive") {
      const search = await searchMoviesDrive([identity.title, identity.originalTitle], config, fetchDocument,
        Math.min(started + 60_000, started + config.budgetMs - 60_000));
      errors += search.errors;
      search.urls.filter(matchesTitle).forEach((url) => candidates.add(url));
    } else if (["movies4u", "rogmovies"].includes(catalogProvider(config))) {
      const search = await searchAdditionalCatalog([identity.title, identity.originalTitle], config, fetchDocument,
        Math.min(started + 60_000, started + config.budgetMs - 60_000));
      errors += search.errors;
      search.urls.filter(matchesTitle).forEach((url) => candidates.add(url));
    } else {
      // This catalog publishes a bounded title search, independent of its homepage.
      for (const title of [...new Set([identity.title, identity.originalTitle])].filter(Boolean)) {
        try {
          const document = await fetchDocument(`${config.baseUrl}/?s=${encodeURIComponent(title)}`, config.baseUrl);
          discoverCatalogPages(document.html || "", config).filter(matchesTitle).forEach((url) => candidates.add(url));
          if (provider === "uhdmovies" && title === identity.title) await pluginPost(document.html || "");
        } catch { errors++; }
      }
    }
    await scoped;
    for (const url of await extra) candidates.add(url);
    // Recent releases supplement the archive until its sitemap catches up. The
    // scheduled importer snapshots these pages; reuse a fresh snapshot instead of
    // fetching them again for every viewer.
    for (let page = 1; page <= config.discoveryPages; page++) {
      signal?.throwIfAborted();
      if (Date.now() - started > config.budgetMs - 60_000) { errors++; break; }
      const indexUrl = catalogIndexUrl(config, page);
      try {
        // Snapshots are an optimisation: a store without them (or a failed read) means fetch.
        const snapshot = await Promise.resolve(repository?.discovery?.(indexUrl)).catch(() => null);
        let found: string[];
        if (snapshot?.checkedAt && Date.now() - new Date(snapshot.checkedAt).getTime() < RECENT_SNAPSHOT_MS && snapshot.urls.length) {
          found = snapshot.urls;
        } else {
          const document = await fetchDocument(indexUrl, config.baseUrl);
          found = discoverCatalogPages(document.html || "", config);
          // Empty or challenge pages never replace a good snapshot.
          const valid = found.flatMap((url) => { try { return [sourcePageUrl(url, config)]; } catch { return []; } });
          if (valid.length) {
            await Promise.resolve(repository?.saveDiscovery?.({ _id: indexUrl, urls: valid,
              etag: document.etag, lastModified: document.lastModified, checkedAt: new Date() })).catch(() => {});
          }
        }
        for (const url of found) {
          if (matchesTitle(url)) candidates.add(url);
        }
      } catch { errors++; }
    }
  }
  const snapshots = new Map<string, { response: SourceResponse; parsed: ParsedSourcePage; matching: MatchResult }>();
  const urls = [...candidates];
  if (shared.scope) {
    const scope = shared.scope;
    const ranks = new Map(urls.map((url) => [url, pageScopeRank(url, scope)]));
    urls.sort((a, b) => ranks.get(b)! - ranks.get(a)!);
  }
  urls.length = Math.min(urls.length, 100);
  if (urls.length < candidates.size) errors++;
  emit({ type: "progress", message: urls.length ? "Taking a closer look…" : "Looking a little further…" });
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(config.concurrency, urls.length) }, async () => {
    while (!signal?.aborted && cursor < urls.length && Date.now() - started < config.budgetMs - 30_000) {
      const url = urls[cursor++];
      try {
        const response = await fetchDocument(url, config.baseUrl);
        if (response.html === null) continue;
        const parsed = parseCatalogPage(response.html, url, config);
        if (!parsed.links.length || parsed.mediaType !== contentType) continue;
        if (parsed.imdbId && identity.imdbId && parsed.imdbId !== identity.imdbId) continue;
        const matching: MatchResult = parsed.imdbId && parsed.imdbId === identity.imdbId ?
          { status: "matched", match: { tmdbId: contentId, mediaType: contentType, method: "imdb" }, reason: null } : await deps.match(parsed);
        if (matching.match?.tmdbId === contentId && matching.match.mediaType === contentType) {
          snapshots.set(url, { response, parsed, matching });
        }
      } catch { errors++; }
    }
  }));
  signal?.throwIfAborted();
  if (cursor < urls.length) errors++;
  if (!snapshots.size) {
    if (sourceUrl && errors === 0) throw new SourceSelectionError("This source page does not match the selected movie or series");
    return { status: errors ? "partial" : "not_found", content: saved, importedPages: 0, errors };
  }
  // Reuse the fetched documents and matching results in the durable importer.
  repository ||= await deps.repository();
  const summary = await deps.run({ urls: [...snapshots.keys()], expectedContent: { tmdbId: contentId, mediaType: contentType } },
    { ...config, batchSize: Math.max(config.batchSize, snapshots.size), budgetMs: Math.max(30_001, config.budgetMs - (Date.now() - started)) }, {
      repository, now: () => new Date(),
      onSaved: (record) => {
        if (!record.parsed || !record.match) return;
        emit({ type: "content", content: { contentId, contentType, sources: [{
          provider: record.provider, sourcePage: record.url, title: record.parsed.title,
          checkedAt: record.checkedAt?.toISOString() || null, links: record.parsed.links,
        }] } });
      },
      fetchDocument: async (url) => {
        const snapshot = snapshots.get(url);
        if (!snapshot) throw new Error("Source page was not validated for this title");
        return snapshot.response;
      },
      match: async (parsed) => {
        const snapshot = [...snapshots.values()].find((entry) => entry.parsed.imdbId === parsed.imdbId &&
          entry.parsed.title === parsed.title && entry.parsed.mediaType === parsed.mediaType);
        if (!snapshot) throw new Error("Source identity changed during import");
        return snapshot.matching;
      },
    });
  const content: ContentWatchSources = summary.skipped ? saved : await deps.lookup(contentId, contentType);
  return { status: summary.skipped ? "busy" : errors + summary.errors > 0 ? "partial" : "imported",
    content, importedPages: summary.matched, errors: errors + summary.errors };
}
