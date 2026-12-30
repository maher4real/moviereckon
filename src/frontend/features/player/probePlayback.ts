import type { DirectMediaSource } from "@/shared/types/watchSources";
import { detectMediaSupport, isTvBrowser, planPlayback, playbackTimeouts } from "./tvPlayback";

/** A reachable manifest, a file extension and loadedmetadata are all insufficient. */
export async function probePlayback(files: DirectMediaSource[], signal: AbortSignal) {
  const support = detectMediaSupport();
  const { sources } = planPlayback(files, support);
  for (const [index, source] of sources.entries()) {
    if (signal.aborted) break;
    if (source.expiresAt && !(Date.parse(source.expiresAt) > Date.now() + 5000)) continue;
    if (await advances(source, support.mse, signal)) {
      return sources.slice(index);
    }
  }
  return [];
}

async function advances(source: DirectMediaSource, mse: boolean, signal: AbortSignal) {
  const Hls = source.format === "hls" && mse ? (await import("hls.js")).default : null;
  if (signal.aborted) return false;
  const media = document.createElement("video");
  const decodedAudio = () => (media as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount;
  if (source.format === "mkv" && typeof decodedAudio() !== "number") return false;
  media.muted = true;
  media.playsInline = true;
  media.preload = "auto";
  const blob = source.hlsPlaylist ? URL.createObjectURL(new Blob([source.hlsPlaylist], { type: "application/vnd.apple.mpegurl" })) : null;
  const url = blob ?? source.url;
  const hls = Hls ? new Hls({ maxBufferLength: 2, maxMaxBufferLength: 4, maxBufferSize: 1_000_000, startLevel: 0 }) : null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void = () => {};
  try {
    return await new Promise<boolean>((resolve) => {
      cancel = () => resolve(false);
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(cancel, playbackTimeouts(isTvBrowser()).load);
      media.onerror = cancel;
      let start: number | undefined;
      media.onplaying = () => { start ??= media.currentTime; };
      media.ontimeupdate = () => {
        if (source.format === "mkv") {
          const frames = media.getVideoPlaybackQuality?.();
          if (!frames || frames.totalVideoFrames <= frames.droppedVideoFrames || !(Number(decodedAudio()) > 0)) return;
        }
        if (start !== undefined && !media.paused && !media.seeking && media.readyState >= 2 &&
            media.videoWidth > 0 && media.currentTime > start + 0.35) resolve(true);
      };
      if (hls && Hls) {
        hls.on(Hls.Events.ERROR, (_, error) => { if (error.fatal) cancel(); });
        hls.loadSource(url);
        hls.attachMedia(media);
      } else media.src = url;
      void media.play().catch(cancel);
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    media.onerror = media.onplaying = media.ontimeupdate = null;
    media.pause();
    hls?.destroy();
    media.removeAttribute("src");
    media.load();
    if (blob) URL.revokeObjectURL(blob);
  }
}
