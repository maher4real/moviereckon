import { createHash } from "crypto";
import {
  type RecommendationsPayload,
} from "./model";

const CACHE_TTL_MS = 90 * 1000;
const CACHE_STALE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = Math.max(
  300,
  Number(process.env.RECOMMENDATIONS_CACHE_MAX_ENTRIES || 2_500),
);
interface RecommendationCacheEntry {
  userId: string;
  revision: string;
  payload: RecommendationsPayload;
  expiresAt: number;
  staleUntil: number;
  updatedAt: number;
}

const recommendationsCache = new Map<string, RecommendationCacheEntry>();

export function cleanupCache(now = Date.now()) {
  recommendationsCache.forEach((entry, key) => {
    if (entry.staleUntil <= now) {
      recommendationsCache.delete(key);
    }
  });

  evictOldestEntries(MAX_CACHE_ENTRIES);
}

function evictOldestEntries(maxEntries: number) {
  if (recommendationsCache.size <= maxEntries) return;

  const overflow = recommendationsCache.size - maxEntries;
  const sorted = Array.from(recommendationsCache.entries()).sort(
    (a, b) => a[1].updatedAt - b[1].updatedAt,
  );

  for (let index = 0; index < overflow; index += 1) {
    const entry = sorted[index];
    if (!entry) break;
    recommendationsCache.delete(entry[0]);
  }
}

function getRevisionDigest(revision: string): string {
  return createHash("sha256").update(revision).digest("hex").slice(0, 24);
}

function getCacheMapKey(userId: string, revision: string): string {
  return `${userId}:${getRevisionDigest(revision)}`;
}

export async function readCachedPayload(
  userId: string,
  revision: string,
): Promise<RecommendationsPayload | null> {
  const now = Date.now();
  const cacheKey = getCacheMapKey(userId, revision);
  const local = recommendationsCache.get(cacheKey);
  if (local && local.revision === revision && local.expiresAt > now) {
    return local.payload;
  }

  return null;
}

export async function readLatestUserPayload(
  userId: string,
  revision: string,
  mode: "fresh" | "stale" = "stale",
): Promise<RecommendationsPayload | null> {
  const now = Date.now();
  const cacheKey = getCacheMapKey(userId, revision);
  const local = recommendationsCache.get(cacheKey);
  if (local) {
    if (mode === "fresh" && local.expiresAt > now) return local.payload;
    if (mode === "stale" && local.staleUntil > now) return local.payload;
  }

  return null;
}

export async function writeCachedPayload(
  userId: string,
  revision: string,
  payload: RecommendationsPayload,
) {
  const now = Date.now();
  const entry: RecommendationCacheEntry = {
    userId,
    revision,
    payload,
    expiresAt: now + CACHE_TTL_MS,
    staleUntil: now + CACHE_STALE_TTL_MS,
    updatedAt: now,
  };
  recommendationsCache.set(getCacheMapKey(userId, revision), entry);
  cleanupCache(now);
}

export function __clearRecommendationsCacheForTests() {
  recommendationsCache.clear();
}
