import { useEffect, useReducer, useRef, useState } from "react";
import { checkWatchLinks, type HostHealth } from "@/frontend/lib/mongodbClient";
import { canCheckWatchLink, directMediaFormat, isDirectFileLink, isResolvableDownload, isResolvablePlayer } from "@/shared/lib/watchSources";
import type { WatchLinkCheck, WatchSourceIdentity, WatchSourceLink } from "@/shared/types/watchSources";

const cache = new Map<string, WatchLinkCheck>();
const keyFor = (identity: WatchSourceIdentity | undefined, link: WatchSourceLink) => JSON.stringify([identity, link]);
const fresh = (check: WatchLinkCheck | undefined, now: number) => !!check && Date.parse(check.validUntil) > now;
function remember(key: string, check: WatchLinkCheck) {
  cache.delete(key); cache.set(key, check);
  while (cache.size > 500) cache.delete(cache.keys().next().value!);
}
const unavailable = (link: WatchSourceLink): WatchLinkCheck => ({ linkId: link.id, url: link.url, available: false, downloads: [],
  checkedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 30_000).toISOString() });

const BATCH_SIZE = 4;
const CONCURRENCY = 4;
// The check endpoint allows 20 requests a minute per user; stay just under it
// across every open panel instead of pacing each batch by a fixed delay.
const BUDGET = 18, WINDOW_MS = 60_000;
const sent: number[] = [];
/** Tests share one module instance; each starts with a fresh request budget. */
export function resetCheckBudgetForTests() { sent.length = 0; }

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
/** Reserve a request slot; returns 0 when one was taken, else how long to wait. */
function takeBudget() {
  const now = Date.now();
  while (sent.length && now - sent[0] >= WINDOW_MS) sent.shift();
  if (sent.length < BUDGET) { sent.push(now); return 0; }
  return WINDOW_MS - (now - sent[0]) + 50;
}
async function waitForBudget(signal: AbortSignal) {
  // Synchronous when a slot is free, so the first requests leave immediately.
  for (let delay = takeBudget(); delay; delay = takeBudget()) {
    await sleep(delay, signal);
    if (signal.aborted) throw signal.reason ?? new DOMException("Request aborted", "AbortError");
  }
}
const retryAfter = (failure: unknown) =>
  failure instanceof Error && "retryAfterMs" in failure && typeof failure.retryAfterMs === "number" && failure.retryAfterMs > 0 ? failure.retryAfterMs : 0;

/**
 * A batch request shared by every hook run that needs its links. Streaming
 * search results re-run the effect often; sharing keeps those runs from
 * aborting and repeating checks that are already on the way.
 */
interface Flight {
  promise: Promise<WatchLinkCheck[]>; controller: AbortController; refs: number;
  /** Results that have streamed in so far, and who wants each next one. */
  arrived: WatchLinkCheck[]; listeners: Set<(check: WatchLinkCheck) => void>;
}
const flights = new Map<string, Flight>();
function release(flight: Flight) {
  flight.refs -= 1;
  // Defer so a run that replaces this one can adopt the flight first.
  setTimeout(() => { if (flight.refs <= 0) flight.controller.abort(); }, 0);
}
function startFlight(identity: WatchSourceIdentity, batch: WatchSourceLink[], force: boolean): Flight {
  const controller = new AbortController();
  const keys = batch.map((link) => keyFor(identity, link));
  const arrived: WatchLinkCheck[] = [];
  const listeners = new Set<(check: WatchLinkCheck) => void>();
  const onCheck = (check: WatchLinkCheck) => { arrived.push(check); listeners.forEach((listener) => listener(check)); };
  const request = () => checkWatchLinks(identity, batch.map((link) => link.id), controller.signal, force, onCheck);
  const flight: Flight = { controller, refs: 0, arrived, listeners, promise: (async () => {
    try {
      return await request().catch(async (failure: unknown) => {
        const delay = retryAfter(failure);
        if (!delay) throw failure;
        await sleep(delay, controller.signal);
        await waitForBudget(controller.signal);
        return request();
      });
    } finally {
      keys.forEach((key) => { if (flights.get(key) === flight) flights.delete(key); });
    }
  })() };
  keys.forEach((key) => flights.set(key, flight));
  return flight;
}

export type WatchLinkPriority = "watch" | "download";

/**
 * How directly a link serves a tab: 2 for its own kind (a player or stream for
 * Watch, a file for Download), 1 for a single-title file that can also play in
 * the app, 0 otherwise. Higher is checked first.
 */
export function linkPriority(link: WatchSourceLink, tab: WatchLinkPriority) {
  const single = link.scope === "movie" || link.scope === "episode";
  const file = isResolvableDownload(link) || isDirectFileLink(link.url);
  if (tab === "download") return file ? 2 : 0;
  return single && (!!directMediaFormat(link.url) || isResolvablePlayer(link)) ? 2 : single && file ? 1 : 0;
}

/**
 * Success rate with a neutral prior, so a host with no history ranks in the middle.
 * A host counts as failing once it has enough recent checks and almost none passed.
 */
export function hostScore(health: HostHealth | undefined, host: string) {
  const { ok = 0, fail = 0 } = health?.[host] ?? {};
  return { rate: (ok + 1) / (ok + fail + 2), failing: ok + fail >= 6 && ok / (ok + fail) < 0.15 };
}

/**
 * Check a few of the best links ahead of time (e.g. the next episode) so they are
 * already verified when the viewer gets there. Uses the same cache, shared
 * requests and request budget as the hook; never retries or reports errors.
 */
export function prewarmWatchLinks(links: WatchSourceLink[], identity: WatchSourceIdentity, limit = 8) {
  const now = Date.now();
  const pending = links.filter(canCheckWatchLink)
    .filter((link) => { const key = keyFor(identity, link); return !fresh(cache.get(key), now) && !flights.has(key); })
    .sort((a, b) => (b.resolution ?? 0) - (a.resolution ?? 0)).slice(0, limit);
  for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
    // Prefetching is optional: skip rather than wait when the budget is used up.
    if (takeBudget() !== 0) return;
    const batch = pending.slice(offset, offset + BATCH_SIZE);
    const flight = startFlight(identity, batch, false);
    flight.refs += 1;
    void flight.promise.then((result) => {
      for (const link of batch) {
        const check = result.find((item) => item.linkId === link.id && item.url === link.url);
        remember(keyFor(identity, link), check && fresh(check, Date.now()) ? check : unavailable(link));
      }
    }, () => {}).finally(() => { flight.refs -= 1; });
  }
}

/** Resolve only after the containing popup opens; never show candidates while checking. */
export function useWorkingWatchLinks(links: WatchSourceLink[], identity?: WatchSourceIdentity, paused = false, health?: HostHealth,
  /** Check links for the tab the viewer is on before the others. */
  priority?: WatchLinkPriority) {
  const forceNext = useRef(false);
  // Health only reorders the queue; it must not restart checks when it arrives.
  const healthRef = useRef(health);
  useEffect(() => { healthRef.current = health; }, [health]);
  const [checks, setChecks] = useState<Record<string, WatchLinkCheck>>({});
  // The order links were first confirmed in, kept across re-runs so cards
  // append one by one instead of reshuffling as more results stream in.
  const arrivalOrder = useRef(new Map<string, number>());
  const [arrival, setArrival] = useState<Record<string, number>>({});
  const [error, setError] = useState(false);
  const [checkedCount, setCheckedCount] = useState(0);
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [cycle, nextCycle] = useReducer((value: number) => value + 1, 0);
  const inputKey = JSON.stringify({ identity, priority, links: links.filter(canCheckWatchLink) });
  useEffect(() => {
    if (paused) {
      setPending(false);
      const clock = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(clock);
    }
    const input = JSON.parse(inputKey) as { identity?: WatchSourceIdentity; priority?: WatchLinkPriority; links: WatchSourceLink[] };
    if (!input.identity || !input.links.length) { setChecks({}); setCheckedCount(0); setError(false); setPending(false); return; }
    const identity = input.identity;
    const force = forceNext.current;
    const controller = new AbortController();
    const held = new Set<Flight>();
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const current: Record<string, WatchLinkCheck> = {};
    const uncached = input.links.filter((link) => {
      const key = keyFor(identity, link), cached = cache.get(key);
      if (!force && fresh(cached, Date.now())) { current[key] = cached!; return false; }
      return true;
    });
    // Links another run is already checking: wait for that request instead of repeating it.
    const adopted = new Map<Flight, WatchSourceLink[]>();
    const queued = uncached.filter((link) => {
      const flight = force ? undefined : flights.get(keyFor(identity, link));
      if (!flight) return true;
      if (!held.has(flight)) { held.add(flight); flight.refs += 1; }
      adopted.set(flight, [...(adopted.get(flight) ?? []), link]);
      return false;
    });
    // Hosts that keep failing go last. Then best quality first, so the top
    // options (and "Play best") are ready after the first round. Within a quality,
    // interleave hosts so one unavailable player cannot occupy every early batch,
    // and break ties toward hosts that have been working.
    const occurrences = new Map<string, number>();
    const queue = queued.map((link) => {
      const quality = link.resolution ?? 0;
      const key = `${quality}:${link.host}`;
      const index = occurrences.get(key) || 0;
      occurrences.set(key, index + 1);
      const wanted = input.priority ? linkPriority(link, input.priority) : 0;
      return { link, quality, index, wanted, ...hostScore(healthRef.current, link.host) };
    }).sort((a, b) => b.wanted - a.wanted || Number(a.failing) - Number(b.failing) || b.quality - a.quality || a.index - b.index || b.rate - a.rate)
      .map(({ link }) => link);
    const arrive = (key: string) => {
      if (arrivalOrder.current.has(key)) return;
      arrivalOrder.current.set(key, arrivalOrder.current.size);
      if (!controller.signal.aborted) setArrival(Object.fromEntries(arrivalOrder.current));
    };
    // Already-verified links arrive at once, best quality first.
    input.links.filter((link) => current[keyFor(identity, link)]?.available)
      .sort((a, b) => (b.resolution ?? 0) - (a.resolution ?? 0)).forEach((link) => arrive(keyFor(identity, link)));
    const cachedCount = input.links.length - uncached.length;
    let completed = cachedCount;
    setCheckedCount(cachedCount);
    setChecks(current); setError(false); setPending(uncached.length > 0);

    const settle = async (flight: Flight, batch: WatchSourceLink[]) => {
      // Show each working link the moment its own check lands.
      let counted = 0;
      const apply = (check: WatchLinkCheck) => {
        const link = batch.find((item) => item.id === check.linkId && item.url === check.url);
        if (!link) return;
        counted += 1;
        if (!controller.signal.aborted) { completed += 1; setCheckedCount(completed); }
        if (!fresh(check, Date.now())) return;
        const key = keyFor(identity, link);
        remember(key, check);
        if (check.available) arrive(key);
        if (!controller.signal.aborted) { current[key] = check; setChecks({ ...current }); setNow(Date.now()); }
      };
      flight.arrived.forEach(apply);
      flight.listeners.add(apply);
      try {
        const result = await flight.promise;
        for (const link of batch) {
          const key = keyFor(identity, link);
          const check = result.find((item) => item.linkId === link.id && item.url === link.url);
          const next = check && fresh(check, Date.now()) ? check : unavailable(link);
          remember(key, next);
          if (next.available) arrive(key);
          if (!controller.signal.aborted) current[key] = next;
        }
        if (!controller.signal.aborted) { setChecks({ ...current }); setNow(Date.now()); }
      } catch {
        // One failed batch must not stop the remaining sources; confirmed results stay.
        if (!controller.signal.aborted) setError(true);
      } finally {
        flight.listeners.delete(apply);
        if (!controller.signal.aborted) { completed += batch.length - counted; setCheckedCount(completed); }
      }
    };
    const batches: WatchSourceLink[][] = [];
    for (let offset = 0; offset < queue.length; offset += BATCH_SIZE) batches.push(queue.slice(offset, offset + BATCH_SIZE));
    const run = async () => {
      // A few requests in flight at once; working links surface as each batch lands.
      let next = 0;
      const worker = async () => {
        while (next < batches.length && !controller.signal.aborted) {
          const batch = batches[next++];
          if (takeBudget() !== 0) { try { await waitForBudget(controller.signal); } catch { return; } }
          const flight = startFlight(identity, batch, force);
          held.add(flight); flight.refs += 1;
          await settle(flight, batch);
        }
      };
      await Promise.all([
        ...[...adopted].map(([flight, batch]) => settle(flight, batch)),
        ...Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker),
      ]);
      if (!controller.signal.aborted) {
        forceNext.current = false; setPending(false);
        const expiry = Math.min(Date.now() + 120_000, ...Object.values(current).map((check) => Date.parse(check.validUntil)));
        retryTimer = setTimeout(nextCycle, Math.max(1000, expiry - Date.now()));
      }
    };
    void run();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { controller.abort(); held.forEach(release); clearTimeout(retryTimer); clearInterval(clock); };
  }, [inputKey, cycle, paused]);
  const confirmed = identity ? links.flatMap((link) => {
    const key = keyFor(identity, link), check = checks[key];
    return check?.available && fresh(check, now) ? [{ link, check, order: arrival[key] ?? Number.MAX_SAFE_INTEGER }] : [];
  }).sort((a, b) => a.order - b.order).map(({ link, check }) => ({ link, check })) : [];
  const refresh = () => {
    forceNext.current = true;
    links.forEach((link) => cache.delete(keyFor(identity, link)));
    arrivalOrder.current.clear(); setArrival({});
    setChecks({}); setNow(Date.now()); nextCycle();
  };
  const reject = (link: WatchSourceLink) => {
    const key = keyFor(identity, link);
    const check: WatchLinkCheck = { ...unavailable(link), validUntil: new Date(Date.now() + 120_000).toISOString() };
    remember(key, check); setChecks((previous) => ({ ...previous, [key]: check }));
  };
  const totalCount = identity ? links.filter(canCheckWatchLink).length : 0;
  return { confirmed, isChecking: pending, isError: error, checkedCount, totalCount, refresh, reject };
}
