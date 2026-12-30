"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Maximize, Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { Video, VideoPlayer, VideoSkin } from "@videojs/react/video";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import "@videojs/react/video/skin.css";
import type { DirectMediaSource } from "@/shared/types/watchSources";
import { isTvBrowser, playbackTimeouts, remoteAction, REMOTE_SEEK_SECONDS, type RemoteAction } from "@/frontend/features/player/tvPlayback";

export interface PlaybackPosition { time: number; paused: boolean; muted: boolean; volume: number; rate: number }

/** A source that has not produced metadata by now is treated as dead, not slow. */
export const LOAD_TIMEOUT_MS = playbackTimeouts(false).load;
/** After this long without a first frame, say so and offer to move on now. */
export const SLOW_LOAD_MS = playbackTimeouts(false).slow;

/** Label a source for the picker: its resolution if known, else "Auto" for an adaptive stream. */
export function sourceLabel(source: DirectMediaSource, index: number) {
  return source.label.match(/\b(?:\d{3,4}p|[48]K)\b/i)?.[0] || (source.format === "hls" ? "Auto" : `Source ${index + 1}`);
}

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function enterFullscreen(frame: HTMLElement | null, element: HTMLVideoElement | null) {
  const target = frame as (HTMLElement & { webkitRequestFullscreen?: () => void }) | null;
  const video = element as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
  try {
    if (target?.requestFullscreen) void target.requestFullscreen().catch(() => video?.webkitEnterFullscreen?.());
    else if (target?.webkitRequestFullscreen) target.webkitRequestFullscreen();
    else video?.webkitEnterFullscreen?.();
  } catch { /* Fullscreen is optional; playback continues inline. */ }
}

export default function VideoJsWatchPlayer({ title, sources, positionRef, onFailure, onProgress, onPlaybackStart, onPrefsChange, onEnded, tv = isTvBrowser() }: {
  title: string;
  sources: DirectMediaSource[];
  positionRef: RefObject<PlaybackPosition | null>;
  onFailure: (url: string) => void;
  /** Called every few seconds while playing, and on pause. */
  onProgress?: (time: number, duration: number) => void;
  onPlaybackStart?: () => void;
  onPrefsChange?: (prefs: { volume: number; muted: boolean; rate: number }) => void;
  onEnded?: () => void;
  /** Remote-control layout: longer start-up allowance, on-screen transport buttons, arrow keys move focus. */
  tv?: boolean;
}) {
  const timeouts = playbackTimeouts(tv);
  const [choice, setChoice] = useState(0);
  const [manifestUrl, setManifestUrl] = useState<{ text: string; url: string }>();
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const wantsPlayback = useRef(false);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearStall = useCallback(() => {
    if (stallTimer.current !== null) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  }, []);
  useEffect(() => () => {
    if (stallTimer.current !== null) clearTimeout(stallTimer.current);
  }, []);
  const source = sources[choice];
  const playlist = source?.hlsPlaylist;
  const loaded = useRef(false);
  const [slow, setSlow] = useState(false);
  // The browser refused to start without a fresh press (TV web views and
  // stricter autoplay policies). Waiting on the viewer is not a dead source.
  const [needsPress, setNeedsPress] = useState(false);
  const [paused, setPaused] = useState(true);
  const lastReport = useRef(0);
  const playbackProbe = useRef<{ url: string; start: number; last: number; reported: boolean } | null>(null);
  const reportFailure = useRef(onFailure);
  useEffect(() => { reportFailure.current = onFailure; });
  useEffect(() => {
    if (!playlist) return;
    const url = URL.createObjectURL(new Blob([playlist], { type: "application/vnd.apple.mpegurl" }));
    const ready = setTimeout(() => setManifestUrl({ text: playlist, url }), 0);
    return () => { clearTimeout(ready); URL.revokeObjectURL(url); };
  }, [playlist]);

  const src = !source ? undefined : playlist ? (manifestUrl?.text === playlist ? manifestUrl.url : undefined) : source.url;
  const sourceUrl = source?.url;

  const requestPlay = useCallback(() => {
    const element = video.current;
    if (!element) return;
    wantsPlayback.current = true;
    const started = element.play();
    void started?.then(() => setNeedsPress(false), (failure: unknown) => {
      if (video.current !== element) return;
      const name = (failure as { name?: unknown } | null)?.name;
      if (name === "NotAllowedError") { clearStall(); wantsPlayback.current = false; setNeedsPress(true); }
      else if (name === "NotSupportedError" && sourceUrl) reportFailure.current(sourceUrl);
    });
  }, [clearStall, sourceUrl]);

  function seekBy(seconds: number) {
    const element = video.current;
    if (!element) return;
    const end = Number.isFinite(element.duration) ? element.duration : Number.POSITIVE_INFINITY;
    element.currentTime = Math.max(0, Math.min(end, element.currentTime + seconds));
  }

  // Ask to play as soon as the element has a source: some TV browsers do not
  // load anything (not even metadata) until play() is called.
  useEffect(() => {
    loaded.current = false;
    if (!src || positionRef.current?.paused) return;
    const start = setTimeout(requestPlay, 0);
    return () => clearTimeout(start);
  }, [src, positionRef, requestPlay]);

  // Some hosts accept the connection and then never send media: no error event
  // fires, so a missing first frame of metadata counts as a failure too. The
  // clock does not run while the browser waits for the viewer to press play.
  useEffect(() => {
    if (!src || !sourceUrl || needsPress || loaded.current) return;
    const timer = setTimeout(() => { if (!loaded.current) reportFailure.current(sourceUrl); }, timeouts.load);
    const hint = setTimeout(() => { if (!loaded.current) setSlow(true); }, timeouts.slow);
    return () => { clearTimeout(timer); clearTimeout(hint); setSlow(false); };
  }, [src, sourceUrl, needsPress, timeouts.load, timeouts.slow]);

  // Put the remote's focus on the player so OK and the arrows work right away.
  useEffect(() => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    if (tv || !active || active === document.body) frame.current?.focus({ preventScroll: true });
    if (tv) frame.current?.scrollIntoView?.({ block: "nearest" });
  }, [tv]);

  useEffect(() => {
    const target = root.current;
    if (!target) return;
    const onKey = (event: KeyboardEvent) => {
      const element = video.current;
      if (!element || event.defaultPrevented) return;
      // Media keys work anywhere in the player; OK and left/right only on the
      // focused picture, so buttons keep their own Enter and arrow behaviour.
      const onFrame = event.target === frame.current;
      const action: RemoteAction | null = remoteAction(event) ??
        (onFrame && (event.key === "Enter" || event.key === " ") ? "toggle" :
          onFrame && event.key === "ArrowRight" ? "forward" : onFrame && event.key === "ArrowLeft" ? "rewind" : null);
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        if (action === "toggle") { if (element.paused) requestPlay(); else element.pause(); }
        else if (action === "play") requestPlay();
        else if (action === "pause" || action === "stop") element.pause();
        else seekBy(action === "forward" ? REMOTE_SEEK_SECONDS : -REMOTE_SEEK_SECONDS);
        return;
      }
      // On a remote, up/down must move focus between the player and the
      // buttons around it, not change the volume (the TV has its own).
      if (tv && (onFrame || event.target === element) && (event.key === "ArrowUp" || event.key === "ArrowDown")) event.stopPropagation();
    };
    target.addEventListener("keydown", onKey, true);
    return () => target.removeEventListener("keydown", onKey, true);
  }, [tv, requestPlay]);

  if (!source) return null;
  function rememberPosition() {
    const element = video.current;
    if (!element) return;
    const time = loaded.current && Number.isFinite(element.currentTime) ? element.currentTime : positionRef.current?.time ?? 0;
    positionRef.current = { time, paused: !wantsPlayback.current,
      muted: element.muted, volume: element.volume, rate: element.playbackRate };
  }
  function failed() {
    clearStall();
    rememberPosition();
    onFailure(source.url);
  }
  function watchForStall() {
    if (wantsPlayback.current && stallTimer.current === null) {
      stallTimer.current = setTimeout(failed, timeouts.stall);
    }
  }
  const props = {
    ref: video,
    playsInline: true,
    preload: "metadata" as const,
    "aria-label": title,
    onError: failed,
    onPlay: () => { wantsPlayback.current = true; setPaused(false); setNeedsPress(false); watchForStall(); },
    onWaiting: watchForStall,
    onPlaying: () => {
      watchForStall();
      const element = video.current;
      if (element && playbackProbe.current?.url !== src && src) playbackProbe.current = { url: src, start: element.currentTime, last: element.currentTime, reported: false };
    },
    onPause: () => {
      wantsPlayback.current = false; setPaused(true); clearStall();
      const element = video.current;
      if (element && onProgress) onProgress(element.currentTime, element.duration);
    },
    onEnded: () => { clearStall(); wantsPlayback.current = false; setPaused(true); onEnded?.(); },
    onTimeUpdate: () => {
      const element = video.current;
      if (!element) return;
      // A CDN can freeze after "playing" without emitting waiting or error.
      // Only actual progress earns another stall window.
      const probe = playbackProbe.current;
      if (probe && probe.url === src && !element.paused && !element.seeking && element.videoWidth > 0 &&
          element.currentTime !== probe.last) {
        probe.last = element.currentTime;
        clearStall();
        watchForStall();
      }
      if (probe && probe.url === src && !probe.reported && !element.paused && !element.seeking &&
          element.videoWidth > 0 && element.currentTime > probe.start + 0.2) {
        probe.reported = true;
        onPlaybackStart?.();
      }
      if (!onProgress || Date.now() - lastReport.current < 5_000) return;
      lastReport.current = Date.now();
      onProgress(element.currentTime, element.duration);
    },
    onVolumeChange: () => {
      const element = video.current;
      if (element) onPrefsChange?.({ volume: element.volume, muted: element.muted, rate: element.playbackRate });
    },
    onRateChange: () => {
      const element = video.current;
      if (element) onPrefsChange?.({ volume: element.volume, muted: element.muted, rate: element.playbackRate });
    },
    onLoadedMetadata: () => {
      loaded.current = true;
      setSlow(false);
      const previous = positionRef.current;
      const element = video.current;
      if (!previous || !element) return;
      element.muted = previous.muted;
      element.volume = previous.volume;
      element.playbackRate = previous.rate;
      if (Number.isFinite(previous.time) && previous.time < element.duration) element.currentTime = previous.time;
      if (!previous.paused && element.paused) requestPlay();
      if (!needsPress) watchForStall();
    },
  };
  const captions = source.captions?.map((track) => <track key={track.url} src={track.url} kind="subtitles" srcLang={track.language} label={track.label} />);
  const transport = "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-white/25 px-3 text-sm font-semibold transition-colors " + focusRing;
  return <div ref={root} className="space-y-2">
    <div ref={frame} tabIndex={0} role="group" aria-label={`${title} player`} data-tv={tv || undefined}
      className={"relative overflow-hidden rounded-lg bg-black outline-none " + focusRing + " data-[tv]:focus:ring-2 data-[tv]:focus:ring-ring data-[tv]:focus:ring-offset-2 data-[tv]:focus:ring-offset-background"}>
      <VideoPlayer title={title}>
        <VideoSkin className="relative aspect-video w-full overflow-hidden rounded-lg bg-black" style={{ "--media-controls-before-start": "visible" } as CSSProperties}>
          {src && (source.format === "hls" ?
            <HlsJsVideo key={src} {...props} source={{ src, type: "application/vnd.apple.mpegurl" }}>{captions}</HlsJsVideo> :
            <Video key={src} {...props} src={src}>{captions}</Video>)}
          {sources.length > 1 && <select aria-label="Video quality" value={choice}
            className={"absolute left-3 top-12 z-10 min-h-9 max-w-[85%] cursor-pointer rounded-md border border-white/25 bg-black/80 px-2 text-sm text-white " + focusRing}
            onChange={(event) => {
              rememberPosition();
              clearStall();
              setChoice(Number(event.target.value));
            }}>
            {sources.map((item, index) => <option key={item.url} value={index}>{sourceLabel(item, index)}</option>)}
          </select>}
          {tv && <div role="toolbar" aria-label="Playback controls" className="pointer-events-none absolute inset-x-2 bottom-14 z-10 flex flex-wrap justify-center gap-1.5 [&>button]:pointer-events-auto">
            <button type="button" className={transport + " bg-black/80 text-white hover:bg-black"} onClick={() => seekBy(-REMOTE_SEEK_SECONDS)} aria-label={`Back ${REMOTE_SEEK_SECONDS} seconds`}>
              <RotateCcw className="h-5 w-5" aria-hidden="true" />{REMOTE_SEEK_SECONDS}s</button>
            <button type="button" className={transport + " bg-primary text-primary-foreground hover:bg-primary/90"}
              onClick={() => { if (video.current?.paused) requestPlay(); else video.current?.pause(); }}>
              {paused ? <Play className="h-5 w-5 fill-current" aria-hidden="true" /> : <Pause className="h-5 w-5 fill-current" aria-hidden="true" />}{paused ? "Play" : "Pause"}</button>
            <button type="button" className={transport + " bg-black/80 text-white hover:bg-black"} onClick={() => seekBy(REMOTE_SEEK_SECONDS)} aria-label={`Forward ${REMOTE_SEEK_SECONDS} seconds`}>
              <RotateCw className="h-5 w-5" aria-hidden="true" />{REMOTE_SEEK_SECONDS}s</button>
            <button type="button" className={transport + " bg-black/80 text-white hover:bg-black"} onClick={() => enterFullscreen(frame.current, video.current)}>
              <Maximize className="h-5 w-5" aria-hidden="true" />Full screen</button>
          </div>}
        </VideoSkin>
      </VideoPlayer>
      {needsPress && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60">
        <button type="button" autoFocus onClick={() => { setNeedsPress(false); requestPlay(); }}
          className={"inline-flex min-h-14 items-center gap-3 rounded-full bg-primary px-8 text-lg font-semibold text-primary-foreground shadow-lg shadow-primary/30 hover:bg-primary/90 " + focusRing}>
          <Play className="h-6 w-6 fill-current" aria-hidden="true" />{tv ? "Press OK to play" : "Play"}
        </button>
      </div>}
    </div>
    {slow && <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg bg-foreground/[0.05] px-3 py-2 text-xs text-muted-foreground">
      This stream is slow to start.
      <button type="button" className={"min-h-9 rounded font-semibold text-primary underline-offset-2 hover:underline " + focusRing} onClick={() => { setSlow(false); failed(); }}>Try another source</button>
    </div>}
  </div>;
}
