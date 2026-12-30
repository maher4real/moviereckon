import "server-only";
import { defaults, runtimeSettings } from "./settings";
import type { ResolvedDownload } from "@/shared/types/watchSources";
import { fileAddons, findAddonFiles } from "../files/addonFiles";
import { findDirectoryFiles } from "../files/directoryFiles";
import { runProviders, type WatchProvider } from "./engine";
import { directoryAliases, nuvioAdapters } from "./nuvio";

interface FileQuery {
  tmdbId?: number;
  titles: string[];
  imdbId?: string | null;
  selection: Parameters<typeof findDirectoryFiles>[1];
}

type FileProvider = WatchProvider<FileQuery, ResolvedDownload[]>;

function stremio(id: keyof typeof fileAddons): FileProvider {
  return {
    id, kind: "stremio",
    search: ({ imdbId, titles, selection }, signal) =>
      findAddonFiles(imdbId, titles, selection,
        id === "plavio" ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : signal,
        { request: fetch }, fileAddons[id]),
  };
}

export function fileProviders(query: FileQuery, settings = defaults()): FileProvider[] {
  const type = query.selection.scope === "movie" ? "movie" : "tv";
  const dahmer = nuvioAdapters(type, undefined, settings).has("directory");
  const yoru = process.env.WATCH_NUVIO_RUNTIME !== "false" && nuvioAdapters(type, "yoru", settings).has("directory");
  const providers: FileProvider[] = [stremio("111477"), {
    id: "directory", kind: dahmer ? "nuvio" : "directory",
    search: ({ titles, selection, tmdbId }, signal) => {
      const names = dahmer ? directoryAliases(titles, type) : titles;
      const plugin = yoru && tmdbId ? { tmdbId, title: titles[0], type } as const : undefined;
      return findDirectoryFiles(names, selection, signal, undefined, plugin);
    },
  }];
  if (settings.plavio) providers.push(stremio("plavio"));
  return providers;
}

export async function searchFiles(query: FileQuery, signal: AbortSignal, providers?: FileProvider[]) {
  const outcomes = await runProviders(providers ?? fileProviders(query, await runtimeSettings()), query, signal);
  const seen = new Set<string>();
  return outcomes.flatMap(result => result.status === "fulfilled" ? result.value : []).filter(file => {
    const key = `${file.filename.toLowerCase()}:${file.sizeBytes ?? file.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
