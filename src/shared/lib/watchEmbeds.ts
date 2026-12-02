/** Published player origins that MovieReckon can host in its watch panel. */
export const watchEmbedOrigins = [
  "https://vaplayer.ru",
  "https://vidsrc2.ru",
] as const;

export interface WatchEmbed {
  url: string;
  server: number;
}

export function canEmbedWatchPlayer(url: string): boolean {
  return watchEmbedOrigins.some((origin) => url.startsWith(origin) &&
    /^\/embed\/(?:movie\/[1-9]\d*|tv\/[1-9]\d*\/\d+\/[1-9]\d*)$/.test(url.slice(origin.length)));
}
