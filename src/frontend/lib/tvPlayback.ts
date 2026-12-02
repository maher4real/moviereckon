import type { DirectMediaSource } from "@/shared/types/watchSources";

/**
 * Smart-TV and streaming-stick browsers and web views (Samsung Tizen, LG webOS,
 * Fire TV, Android/Google TV, Sony BRAVIA, Hisense VIDAA, HbbTV and similar).
 * Used only to pick remote-friendly behaviour, never to block playback.
 */
// Case-sensitive on purpose: Fire TV models are upper-case "AFT…" codes, which
// must not match ordinary words such as "after".
const TV_USER_AGENT = /\b(?:SMART-TV|SmartTV|Smart TV|Tizen|Web0S|webOS|NetCast|HbbTV|VIDAA|BRAVIA|AFT[A-Z0-9]{1,8}|Android TV|AndroidTV|GoogleTV|Google TV|CrKey|Chromecast|SHIELD|MiBOX|AppleTV|Roku|PhilipsTV|Opera TV|Viera|Hisense|AQUOS|TV Bro)\b/;

export function isTvBrowser(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return TV_USER_AGENT.test(userAgent);
}

export interface MediaSupport {
  /** hls.js can run with this browser's Media Source Extensions and codecs. */
  mse: boolean;
  /** The browser's own player claims HLS (Safari, many TV media stacks). */
  nativeHls: boolean;
}

type MediaSourceLike = { isTypeSupported?: (type: string) => boolean; prototype?: unknown };

/** Mirror hls.js's own `isSupported()` check without loading hls.js. */
export function detectMediaSupport(scope: Record<string, unknown> | undefined = typeof window === "undefined" ? undefined : window as unknown as Record<string, unknown>,
  createVideo: () => { canPlayType(type: string): string } | null = () => typeof document === "undefined" ? null : document.createElement("video")): MediaSupport {
  const source = (scope?.ManagedMediaSource || scope?.MediaSource || scope?.WebKitMediaSource) as MediaSourceLike | undefined;
  const buffer = (scope?.SourceBuffer || scope?.WebKitSourceBuffer) as { prototype?: Record<string, unknown> } | undefined;
  let mse = false;
  try {
    if (typeof source?.isTypeSupported === "function" && (!buffer ||
        (typeof buffer.prototype?.appendBuffer === "function" && typeof buffer.prototype?.remove === "function"))) {
      mse = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=av01.0.01M.08",
        "video/mp4;codecs=vp09.00.50.08", "audio/mp4;codecs=mp4a.40.2", "audio/mp4;codecs=fLaC"]
        .some((type) => source.isTypeSupported?.(type));
    }
  } catch { mse = false; }
  let nativeHls = false;
  try {
    const video = createVideo();
    nativeHls = !!video && ["application/vnd.apple.mpegurl", "application/x-mpegURL"].some((type) => !!video.canPlayType(type));
  } catch { nativeHls = false; }
  return { mse, nativeHls };
}

export interface PlaybackPlan { sources: DirectMediaSource[]; unsupported: number }

/**
 * Keep only the sources this browser can play, and rewrite HLS for the native
 * player when hls.js cannot run:
 * - hls.js plays the validated playlist text (as a blob URL) straight from the CDN.
 * - A native player cannot open a blob: playlist and does not skip the
 *   disguised prefixes some CDNs put on segments, so only sources marked
 *   `nativePlayback` (a public playlist of plain MPEG-TS) are handed to it,
 *   by their own URL.
 */
export function planPlayback(sources: DirectMediaSource[], support: MediaSupport): PlaybackPlan {
  const playable = sources.flatMap((source): DirectMediaSource[] => {
    if (source.format !== "hls" || support.mse) return [source];
    if (!support.nativeHls) return [];
    if (!source.hlsPlaylist) return [source];
    if (!source.nativePlayback) return [];
    const { hlsPlaylist: _playlist, ...rest } = source;
    return [rest];
  });
  return { sources: playable, unsupported: sources.length - playable.length };
}

/** TV hardware and Wi-Fi start streams slower; do not mistake that for a dead source. */
export function playbackTimeouts(tv: boolean) {
  return tv ? { load: 30_000, slow: 12_000, stall: 25_000 } : { load: 15_000, slow: 8_000, stall: 15_000 };
}

export type RemoteAction = "toggle" | "play" | "pause" | "stop" | "forward" | "rewind";

// Legacy keyCodes still sent by Tizen, webOS, HbbTV and some Android TV remotes.
const REMOTE_KEY_CODES: Record<number, RemoteAction> = {
  179: "toggle", 10252: "toggle", 415: "play", 19: "pause", 413: "stop", 417: "forward", 412: "rewind",
};
const REMOTE_KEYS: Record<string, RemoteAction> = {
  MediaPlayPause: "toggle", MediaPlay: "play", MediaPause: "pause", MediaStop: "stop",
  MediaFastForward: "forward", MediaRewind: "rewind", MediaTrackNext: "forward", MediaTrackPrevious: "rewind",
};

/** Map a remote's media key to a player action; plain keyboard keys stay with the player's own hotkeys. */
export function remoteAction(event: { key: string; keyCode?: number }): RemoteAction | null {
  return REMOTE_KEYS[event.key] ?? (event.keyCode ? REMOTE_KEY_CODES[event.keyCode] ?? null : null);
}

/** The remote's Back button: Samsung Tizen (10009), LG webOS (461), Android TV ("GoBack"). */
export function isRemoteBack(event: { key: string; keyCode?: number }): boolean {
  return event.key === "GoBack" || event.keyCode === 10009 || event.keyCode === 461;
}

/** Seconds a remote's left/right or rewind/forward button moves playback. */
export const REMOTE_SEEK_SECONDS = 10;
