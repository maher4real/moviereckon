import "server-only";
import { load } from "cheerio";
import { sourcePageUrl, type ImporterConfig } from "@/backend/services/watch/config";
import { nuvioAdapters } from "./nuvio";
import { selectCard } from "./nuvioRuntime";

/** Project only post titles into QuickJS. Resolve returned indices against trusted page links. */
export async function yoruCatalogPost(config: ImporterConfig, html: string,
  query: Omit<Parameters<typeof selectCard>[1], "cards">, signal?: AbortSignal) {
  const id = config.provider;
  if ((id !== "4khdhub" && id !== "moviesmod" && id !== "uhdmovies") || !html || signal?.aborted ||
    process.env.WATCH_NUVIO_RUNTIME === "false" || !(config.yoru ?? nuvioAdapters(query.type, "yoru").has(id))) return null;
  const $ = load(html);
  const selector = id === "4khdhub" ? "a.movie-card[href]" : id === "moviesmod" ? "#content_box article > a[href]" : "article.gridlove-post, article.latestPost";
  const rows = $(selector).slice(0, 50).toArray().flatMap(node => {
    const row = $(node);
    if (row.closest("nav,footer,aside,.related-posts,#comments").length) return [];
    const link = id !== "uhdmovies" ? row : row.find("div.entry-image > a, h2.title a, a").first();
    const href = link.attr("href");
    if (!href) return [];
    try {
      const url = sourcePageUrl(new URL(href, config.baseUrl).href, config);
      if (id === "4khdhub" && !/-(?:movie|series)-\d+\/$/.test(url)) return [];
      const title = row.find(".movie-card-title, h1.sanket, h2.title a").text() || link.attr("title") || link.text();
      const format = row.find(".movie-card-format").toArray().map(el => $(el).text().trim())
        .find(text => text === "Movies" || text === "Series") ?? "";
      const year = row.find(".movie-card-meta").text().trim().slice(0, 4);
      return [{ url, title: title.trim().slice(0, 400), year, format }];
    } catch { return []; }
  });
  const index = await selectCard(id, { ...query, cards: rows.map(row => row.title), details: rows.map(({ year, format }) => ({ year, format })) }, signal ?? new AbortController().signal);
  return index === null ? null : rows[index].url;
}
