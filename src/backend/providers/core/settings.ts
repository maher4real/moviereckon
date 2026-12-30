import "server-only";
import { z } from "zod";
import { connectToDatabase } from "@/backend/database/mongodb";
import manifests from "./nuvio.json";
import type { ProviderSettings } from "@/shared/types/providerSettings";

const pluginIds = z.enum(["4khdhub", "moviesmod", "uhdmovies", "hdhub4u", "moviesdrive", "movies4u", "dahmermovies"]);
const scraper = z.object({ id: pluginIds, enabled: z.boolean(), supportedTypes: z.array(z.enum(["movie", "tv"])).max(2) });
const repository = z.object({ scrapers: z.array(z.unknown()).min(1).max(1000) });
export const manifestUrl = z.string().max(350).regex(/^https:\/\/raw\.githubusercontent\.com\/[\w-]+\/[\w.-]+\/(?:[\w.-]+\/)+manifest\.json$/)
  .refine(url => new URL(url).href === url);
export const action = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), url: manifestUrl }),
  z.object({ op: z.literal("toggle"), name: z.string().max(350), enabled: z.boolean() }),
  z.object({ op: z.literal("remove"), name: z.string().max(350) }),
  z.object({ op: z.literal("refresh") }),
]);
export function defaults(): ProviderSettings {
  const enabled = (process.env.WATCH_NUVIO_REPOS ?? "yoru,d3adlyrocket").split(",").map(s => s.trim().toLowerCase());
  return { repos: manifests.map(repo => ({ ...repo, enabled: enabled.includes(repo.name) })),
    plavio: process.env.WATCH_PLAVIO_ENABLED === "true", revision: 0 };
}

export async function readManifest(url: string) {
  const response = await fetch(manifestUrl.parse(url), { signal: AbortSignal.timeout(6000), redirect: "error", cache: "no-store" });
  if (!response.ok || !response.body) throw Error("Manifest unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1_048_576) throw Error("Manifest too large");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const entries = repository.parse(JSON.parse(Buffer.concat(chunks).toString())).scrapers;
  const mapped = entries.flatMap(entry => {
    const parsed = scraper.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  if (!mapped.length) throw Error("No compatible entries");
  return mapped;
}

async function collection() {
  const { db } = await connectToDatabase();
  return db.collection<ProviderSettings & { _id: string }>("watch_provider_settings");
}
export async function readSettings(): Promise<ProviderSettings> {
  const row = await (await collection()).findOne({ _id: "global" });
  return row ? { repos: row.repos, revision: row.revision, plavio: row.plavio } : defaults();
}

export async function runtimeSettings() {
  return process.env.MONGODB_URI ? readSettings().catch(() => defaults()) : defaults();
}

export async function changeSettings(state: ProviderSettings, input: z.infer<typeof action>) {
  const repos = state.repos;
  if (input.op === "add") {
    if (repos.length >= 10 || repos.some(r => r.manifest === input.url)) throw Error("Duplicate or full");
    const scrapers = await readManifest(input.url);
    repos.push({ name: input.url.split("/").slice(3,5).join("/"), manifest: input.url, enabled: true,
      refreshed: new Date().toISOString(), scrapers });
  } else if (input.op === "refresh") {
    await Promise.all(repos.map(async repo => {
      try {
        repo.scrapers = await readManifest(repo.manifest);
        repo.refreshed = new Date().toISOString();
        repo.stale = false;
      } catch { repo.stale = true; }
    }));
  } else if (input.op === "toggle" && input.name === "plavio") {
    state.plavio = input.enabled;
  } else {
    const index = repos.findIndex(r => r.manifest === input.name);
    if (index < 0) throw Error("Unknown repository");
    if (input.op === "toggle") repos[index].enabled = input.enabled;
    else if (manifests.some(m => m.manifest === input.name)) throw Error("Built-in repository");
    else repos.splice(index, 1);
  }
  return { ...state, revision: state.revision + 1 };
}

export async function saveSettings(input: z.infer<typeof action>) {
  const previous = await readSettings();
  const next = await changeSettings(previous, input);
  const result = await (await collection()).replaceOne({ _id: "global", revision: previous.revision },
    next, { upsert: previous.revision === 0 });
  if (!result.matchedCount && !result.upsertedCount) throw Error("Settings changed");
  return next;
}
