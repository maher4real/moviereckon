import { discoverAdditionalPages, parseAdditionalPage } from "./additionalCatalogs";
import { load } from "cheerio";
import { discoverWordpressPages, parseWordpressPage } from "./wordpressCatalog";
import { discoverMoviesDrivePages, parseMoviesDrivePage } from "./moviesDrive";
import type { ImporterConfig } from "@/backend/services/watch/config";
import { discoverSourcePages, normalizeSourceTitle, parseSourcePage, publicLink } from "@/backend/services/watch/parser";

export const FOUR_K_ORIGIN = "https://4khdhub.one";
export const CATALOG_NAMES = { hdhub: "HDHub", "4khdhub": "4KHDHub", moviesmod: "MoviesMod", bollyflix: "BollyFlix", uhdmovies: "UHDMovies", movies4u: "Movies4U", rogmovies: "RogMovies", moviesdrive: "MoviesDrive" } as const;
export const catalogProvider = (config: ImporterConfig) => config.provider || "hdhub";

export function discoverCatalogPages(html: string, config: ImporterConfig): string[] {
  if (["movies4u", "rogmovies"].includes(catalogProvider(config))) return discoverAdditionalPages(html, config);
  if (catalogProvider(config) === "hdhub") return discoverSourcePages(html, config.baseUrl);
  if (catalogProvider(config) === "moviesdrive") return discoverMoviesDrivePages(html, config.baseUrl);
  if (catalogProvider(config) !== "4khdhub") return discoverWordpressPages(html, config.baseUrl);
  const $ = load(html);
  return [...new Set($("a.movie-card[href]").toArray().flatMap((node) => {
    const url = publicLink($(node).attr("href") || "", config.baseUrl);
    return url?.origin === config.baseUrl && !url.search && !url.hash &&
      /^\/[^/]+-(?:movie|series)-\d+\/$/.test(url.pathname) ? [url.href] : [];
  }))];
}

export function parseCatalogPage(html: string, url: string, config: ImporterConfig) {
  if (["movies4u", "rogmovies"].includes(catalogProvider(config))) return parseAdditionalPage(html, url, config);
  if (catalogProvider(config) === "hdhub") return parseSourcePage(html, url);
  if (catalogProvider(config) === "moviesdrive") return parseMoviesDrivePage(html, url);
  if (catalogProvider(config) !== "4khdhub") return parseWordpressPage(html, url);
  const $ = load(html);
  // Adapt only published file rows. Never include related titles or navigation.
  const page = load("<main><h1></h1></main>");
  let title = $("h1").first().text();
  // This catalog keeps the release year in Open Graph metadata, outside h1.
  const ogTitle = $("meta[property='og:title']").attr("content") || "";
  const ogIdentity = ogTitle.match(/^(.*?)\s*\(((?:19|20)\d{2})\)/);
  if (!/\((?:19|20)\d{2}\)/.test(title) && ogIdentity &&
      normalizeSourceTitle(ogIdentity[1]) === normalizeSourceTitle(title)) title += ` (${ogIdentity[2]})`;
  if (/-series-\d+\/$/.test(new URL(url).pathname)) title += " (Season)";
  page("h1").text(title);
  $(".download-item").each((_, row) => {
    const header = $(row).find(".download-header").text();
    const metadata = $(row).find(".file-title").first().text() || header;
    const heading = page("<h3></h3>").text(metadata);
    // Each file card establishes its own scope, even when its filename is missing.
    page("main").append("<h2>Download Links</h2>").append(heading);
    $(row).find("a[href]").each((_, node) => {
      const block = page("<p></p>").text(`${metadata} ${header} `);
      block.append(page("<a></a>").attr("href", $(node).attr("href") || "").text($(node).text()));
      page("main").append(block);
    });
  });
  return parseSourcePage(page.html(), url);
}

export const catalogIndexUrl = (config: ImporterConfig, page: number) =>
  `${config.baseUrl}${page === 1 ? "/" : catalogProvider(config) === "4khdhub" ? `/?pagex=${page}` : `/page/${page}/`}`;
