import "server-only";

/** Catalogs persist pages. File providers return short-lived results only. */
export interface WatchProvider<Query, Result> {
  id: string;
  kind: "catalog" | "directory" | "stremio" | "nuvio";
  search(query: Query, signal: AbortSignal): Promise<Result>;
}

/** Preserve registry order for ties while delivering each completion immediately. */
export function runProviders<Q, R>(
  providers: readonly WatchProvider<Q, R>[], query: Q, signal: AbortSignal,
  onComplete?: (id: string, result: PromiseSettledResult<R>) => void,
) {
  const unique = new Map<string, WatchProvider<Q, R>>();
  for (const provider of providers) if (!unique.has(provider.id)) unique.set(provider.id, provider);
  return Promise.all([...unique.values()].map(async (provider) => {
    let result: PromiseSettledResult<R>;
    try {
      signal.throwIfAborted();
      result = { status: "fulfilled", value: await provider.search(query, signal) };
    } catch (reason) {
      result = { status: "rejected", reason };
    }
    onComplete?.(provider.id, result);
    return result;
  }));
}
