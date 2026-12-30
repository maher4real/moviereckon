import "server-only";
import type { Collection } from "mongodb";
import { connectToDatabase } from "@/backend/database/mongodb";
import type { SourceMediaType, WatchLinkCheck, WatchSearchScope } from "@/shared/types/watchSources";

/** How long a completed catalog search stands in for a new one. */
export const SEARCH_FRESH_MS = 6 * 60 * 60_000;
/** A search that found nothing is retried sooner: titles appear on catalogs over time. */
export const SEARCH_EMPTY_MS = 30 * 60_000;

interface SearchMarker { _id: string; searchedAt: Date; found: boolean; expiresAt: Date }
/** A check verdict plus the moment its stream player URL stops being usable. */
export interface StoredCheck { result: WatchLinkCheck; watchUntil: number }
interface CheckRecord extends StoredCheck { _id: string; expiresAt: Date }
/** Per-host, per-day tally of real link checks (cached verdicts are not counted). */
interface HostDay { _id: string; host: string; day: string; ok: number; fail: number; expiresAt: Date;
  failures?: Partial<Record<NonNullable<WatchLinkCheck["failure"]>, number>> }
/** How many recent days of host outcomes count toward its health. */
export const HOST_HEALTH_DAYS = 2;
/** A catalog's working domain and its recent search failures. */
interface CatalogState { _id: string; origin?: string; originAt?: Date; failures: number; openUntil?: Date; updatedAt: Date }
/** Consecutive failed searches before a catalog is skipped, and for how long. */
export const CATALOG_FAILURE_LIMIT = 3;
export const CATALOG_SKIP_MS = 15 * 60_000;

const enabled = () => !!process.env.MONGODB_URI;
let ready: Promise<{ searches: Collection<SearchMarker>; checks: Collection<CheckRecord>; hosts: Collection<HostDay>; catalogs: Collection<CatalogState> }> | undefined;
function collections() {
  ready ??= (async () => {
    const { db } = await connectToDatabase();
    const searches = db.collection<SearchMarker>("watch_source_searches");
    const checks = db.collection<CheckRecord>("watch_link_checks");
    const hosts = db.collection<HostDay>("watch_host_health");
    const catalogs = db.collection<CatalogState>("watch_catalog_state");
    // Mongo removes expired entries itself; reads also filter on expiresAt, so these
    // TTL indexes are housekeeping: create them in the background, never in a request.
    void Promise.all([
      searches.createIndex({ expiresAt: 1 }, { name: "watch_search_expiry", expireAfterSeconds: 0 }),
      checks.createIndex({ expiresAt: 1 }, { name: "watch_check_expiry", expireAfterSeconds: 0 }),
      hosts.createIndex({ expiresAt: 1 }, { name: "watch_host_expiry", expireAfterSeconds: 0 }),
      hosts.createIndex({ host: 1, day: 1 }, { name: "watch_host_day" }),
    ]).catch(() => undefined);
    return { searches, checks, hosts, catalogs };
  })().catch((error: unknown) => { ready = undefined; throw error; });
  return ready;
}

export const searchCacheKey = (id: number, type: SourceMediaType, scope?: Partial<WatchSearchScope>) =>
  `${type}:${id}:${scope?.season ?? "*"}:${scope?.episode ?? "*"}`;

/** Caching is an optimisation: every failure reads as a miss and never breaks a search or check. */
export async function recentSearch(key: string, now = Date.now()) {
  if (!enabled()) return null;
  try { return await (await collections()).searches.findOne({ _id: key, expiresAt: { $gt: new Date(now) } }); } catch { return null; }
}

export async function rememberSearch(key: string, found: boolean, now = Date.now()) {
  if (!enabled()) return;
  try {
    await (await collections()).searches.replaceOne({ _id: key },
      { searchedAt: new Date(now), found, expiresAt: new Date(now + (found ? SEARCH_FRESH_MS : SEARCH_EMPTY_MS)) }, { upsert: true });
  } catch { /* best effort */ }
}

export async function storedCheck(key: string, now = Date.now()): Promise<StoredCheck | null> {
  if (!enabled()) return null;
  try {
    const record = await (await collections()).checks.findOne({ _id: key, expiresAt: { $gt: new Date(now) } });
    return record ? { result: record.result, watchUntil: record.watchUntil } : null;
  } catch { return null; }
}

export async function storeCheck(key: string, stored: StoredCheck) {
  if (!enabled()) return;
  try {
    await (await collections()).checks.replaceOne({ _id: key },
      { ...stored, expiresAt: new Date(stored.result.validUntil) }, { upsert: true });
  } catch { /* best effort */ }
}

const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

export async function recordHostOutcome(host: string, ok: boolean, now = Date.now(), failure?: WatchLinkCheck["failure"]) {
  if (!enabled() || !host) return;
  const day = dayOf(now);
  try {
    await (await collections()).hosts.updateOne({ _id: `${host}:${day}` }, {
      $inc: { ok: ok ? 1 : 0, fail: ok ? 0 : 1, ...(!ok && failure ? { [`failures.${failure}`]: 1 } : {}) },
      $setOnInsert: { host, day, expiresAt: new Date(now + (HOST_HEALTH_DAYS + 1) * 86_400_000) },
    }, { upsert: true });
  } catch { /* best effort */ }
}

/** Recent check outcomes per host; hosts without data are omitted. */
export async function hostHealth(hosts: string[], now = Date.now()): Promise<Record<string, { ok: number; fail: number }>> {
  if (!enabled() || !hosts.length) return {};
  const days = Array.from({ length: HOST_HEALTH_DAYS }, (_, index) => dayOf(now - index * 86_400_000));
  try {
    const rows = await (await collections()).hosts.find({ host: { $in: hosts }, day: { $in: days } }).toArray();
    const totals: Record<string, { ok: number; fail: number }> = {};
    for (const row of rows) {
      const total = totals[row.host] ??= { ok: 0, fail: 0 };
      total.ok += row.ok; total.fail += row.fail;
    }
    return totals;
  } catch { return {}; }
}

/** The last domain a catalog answered on, so cold instances skip dead defaults. */
export async function catalogOrigin(provider: string): Promise<string | null> {
  if (!enabled()) return null;
  try { return (await (await collections()).catalogs.findOne({ _id: provider }))?.origin ?? null; } catch { return null; }
}

export async function rememberCatalogOrigin(provider: string, origin: string, now = Date.now()) {
  if (!enabled()) return;
  try {
    await (await collections()).catalogs.updateOne({ _id: provider },
      { $set: { origin, originAt: new Date(now), updatedAt: new Date(now) }, $setOnInsert: { failures: 0 } }, { upsert: true });
  } catch { /* best effort */ }
}

/** Catalogs whose recent searches all failed; they are skipped until the window passes. */
export async function skippedCatalogs(providers: string[], now = Date.now()): Promise<Set<string>> {
  if (!enabled() || !providers.length) return new Set();
  try {
    const rows = await (await collections()).catalogs.find({ _id: { $in: providers }, openUntil: { $gt: new Date(now) } }).toArray();
    return new Set(rows.map((row) => row._id));
  } catch { return new Set(); }
}

export async function recordCatalogOutcome(provider: string, ok: boolean, now = Date.now()) {
  if (!enabled()) return;
  try {
    const { catalogs } = await collections();
    if (ok) {
      await catalogs.updateOne({ _id: provider }, { $set: { failures: 0, updatedAt: new Date(now) }, $unset: { openUntil: "" } }, { upsert: true });
      return;
    }
    const state = await catalogs.findOneAndUpdate({ _id: provider }, { $inc: { failures: 1 }, $set: { updatedAt: new Date(now) } },
      { upsert: true, returnDocument: "after" });
    if ((state?.failures ?? 0) >= CATALOG_FAILURE_LIMIT) {
      await catalogs.updateOne({ _id: provider }, { $set: { openUntil: new Date(now + CATALOG_SKIP_MS), failures: 0 } });
    }
  } catch { /* best effort */ }
}
