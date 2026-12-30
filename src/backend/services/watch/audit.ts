import "server-only";
import { connectToDatabase } from "@/backend/database/mongodb";
import { canCheckWatchLink, isDirectFileLink, isResolvableDownload } from "@/shared/lib/watchSources";
import { checkWatchLink } from "./availability";
import type { SourcePageRecord } from "./store";

/** Sample recent matched movies and exact episodes without creating a second schedule. */
export async function auditRecentWatchSources() {
  const { db } = await connectToDatabase();
  const collection = db.collection<SourcePageRecord>("watch_source_pages");
  const checks = await Promise.all((["movie", "tv"] as const).map(async (contentType) => {
    const records = await collection.find({ status: "matched", "match.mediaType": contentType })
      .sort({ checkedAt: -1 }).limit(12).toArray();
    const candidates = records.flatMap(({ parsed, match }) => !parsed || !match ? [] : parsed.links.flatMap((link) => {
      const exact = contentType === "movie" ? link.scope === "movie" :
        link.scope === "episode" && link.season != null && link.episode != null;
      return exact && canCheckWatchLink(link) ? [{ link, title: parsed.title, contentId: match.tmdbId }] : [];
    }));
    const queue: typeof candidates = [];
    for (const download of [false, true]) {
      const hosts = new Set<string>();
      for (const candidate of candidates) {
        const { link } = candidate;
        if ((isDirectFileLink(link.url) || isResolvableDownload(link)) !== download || hosts.has(link.host)) continue;
        hosts.add(link.host);
        queue.push(candidate);
        if (hosts.size === 2) break;
      }
    }
    return Promise.allSettled(queue.map(({ link, title, contentId }) => checkWatchLink(link, title, { contentId, contentType }, undefined, true)));
  }));
  const results = checks.flat();
  const available = results.filter((result) => result.status === "fulfilled" && result.value.available).length;
  return { checked: results.length, available };
}
