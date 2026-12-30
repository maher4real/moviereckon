import { expect, it } from "vitest";
import { getCatalogConfigs } from "@/backend/services/watch/config";
import { createCatalogFetcher } from "./catalogDomains";
import { discoverCatalogPages } from "./catalogs";

it.runIf(process.env.WATCH_LIVE_AUDIT === "true")("audits fresh catalog post discovery", async () => {
  const catalogFetcher = createCatalogFetcher(undefined, { get: async () => null, set: async () => {} });
  const configs = getCatalogConfigs();
  const counts = await Promise.all(configs.map(async config => {
    const provider = config.provider || "hdhub";
    try {
      const result = await catalogFetcher(config)(config.baseUrl + "/", config.baseUrl, {}, { signal: AbortSignal.timeout(18_000) });
      const urls = discoverCatalogPages(result.html ?? "", config);
      console.log(provider, new URL(result.finalUrl || config.baseUrl).host, urls.length);
      return urls.length;
    } catch (error) {
      console.log(provider, error instanceof Error ? error.name : "Error");
      return 0;
    }
  }));
  expect(counts.every(count => count > 0)).toBe(true);
}, 30000);
