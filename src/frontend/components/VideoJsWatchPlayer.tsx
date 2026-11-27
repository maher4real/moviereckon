"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Video, VideoPlayer, VideoSkin } from "@videojs/react/video";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import "@videojs/react/video/skin.css";
import type { DirectMediaSource } from "@/shared/types/watchSources";

export interface PlaybackPosition { time: number; paused: boolean; muted: boolean; volume: number; rate: number }

const STALL_TIMEOUT_MS = 15_000;
/** A source that has not produced metadata by now is treated as dead, not slow. */
export const LOAD_TIMEOUT_MS = 15_000;
/** After this long without a first frame, say so and offer to move on now. */
export const SLOW_LOAD_MS = 8_000;

/** Label a source for the picker: its resolution if known, else "Auto" for an adaptive stream. */
export function sourceLabel(source: DirectMediaSource, index: number) {
  return source.label.match(/\b(?:\d{3,4}p|[48]K)\b/i)?.[0] || (source.format === "hls" ? "Auto" : `Source ${index + 1}`);
}

export default function VideoJsWatchPlayer({ title, sources, positionRef, onFailure, onProgress, onPrefsChange, onEnded }: {
  title: string;
  sources: DirectMediaSource[];
  positionRef: RefObject<PlaybackPosition | null>;
  onFailure: (url: string) => void;
  /** Called every few seconds while playing, and on pause. */
  onProgress?: (time: number, duration: number) => void;
  onPrefsChange?: (prefs: { volume: number; muted: boolean; rate: number }) => void;
  onEnded?: () => void;
}) {
  const [choice, setChoice] = useState(0);
  const [manifestUrl, setManifestUrl] = useState<{ text: string; url: string }>();
  const video = useRef<HTMLVideoElement>(null);
  const wantsPlayback = useRef(false);
  const stallTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function clearStall() {
    if (stallTimer.current !== null) clearTimeout(stallTimer.current);
    stallTimer.current = null;
  }
  useEffect(() => () => {
    if (stallTimer.current !== null) clearTimeout(stallTimer.current);
  }, []);
  const source = sources[choice];
  const playlist = source?.hlsPlaylist;
  const loaded = useRef(false);
  const [slow, setSlow] = useState(false);
  const lastReport = useRef(0);
  const reportFailure = useRef(onFailure);
  useEffect(() => { reportFailure.current = onFailure; });
  useEffect(() => {
    if (!playlist) return;
    const url = URL.createObjectURL(new Blob([playlist], { type: "application/vnd.apple.mpegurl" }));
    const ready = setTimeout(() => setManifestUrl({ text: playlist, url }), 0);
    return () => { clearTimeout(ready); URL.revokeObjectURL(url); };
  }, [playlist]);

  const src = !source ? undefined : playlist ? (manifestUrl?.text === playlist ? manifestUrl.url : undefined) : source.url;
  // Some hosts accept the connection and then never send media: no error event
  // fires, so a missing first frame of metadata counts as a failure too.
  const sourceUrl = source?.url;
  useEffect(() => {
    if (!src || !sourceUrl) return;
    loaded.current = false;
    const timer = setTimeout(() => { if (!loaded.current) reportFailure.current(sourceUrl); }, LOAD_TIMEOUT_MS);
    const hint = setTimeout(() => { if (!loaded.current) setSlow(true); }, SLOW_LOAD_MS);
    return () => { clearTimeout(timer); clearTimeout(hint); setSlow(false); };
  }, [src, sourceUrl]);
  if (!source) return null;
  function rememberPosition() {
    const element = video.current;
    if (!element) return;
    const time = element.currentTime || positionRef.current?.time || 0;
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
      stallTimer.current = setTimeout(failed, STALL_TIMEOUT_MS);
    }
  }
  const props = {
    ref: video,
    playsInline: true,
    preload: "metadata" as const,
    "aria-label": title,
    onError: failed,
    onPlay: () => { wantsPlayback.current = true; watchForStall(); },
    onWaiting: watchForStall,
    onPlaying: clearStall,
    onPause: () => {
      wantsPlayback.current = false; clearStall();
      const element = video.current;
      if (element && onProgress) onProgress(element.currentTime, element.duration);
    },
    onEnded: () => { clearStall(); wantsPlayback.current = false; onEnded?.(); },
    onTimeUpdate: () => {
      const element = video.current;
      if (!element || !onProgress || Date.now() - lastReport.current < 5_000) return;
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
      if (!previous.paused) void element.play().catch(() => {});
    },
  };
  const captions = source.captions?.map((track) => <track key={track.url} src={track.url} kind="subtitles" srcLang={track.language} label={track.label} />);
  return <div className="space-y-2">
    {src && <VideoPlayer title={title}>
      <VideoSkin className="aspect-video w-full overflow-hidden rounded-lg bg-black" style={{ "--media-controls-before-start": "visible" } as CSSProperties}>
        {source.format === "hls" ?
          <HlsJsVideo key={src} {...props} source={{ src, type: "application/vnd.apple.mpegurl" }}>{captions}</HlsJsVideo> :
          <Video key={src} {...props} src={src}>{captions}</Video>}
      </VideoSkin>
    </VideoPlayer>}
    {slow && <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg bg-foreground/[0.05] px-3 py-2 text-xs text-muted-foreground">
      This stream is slow to start.
      <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => { setSlow(false); failed(); }}>Try another source</button>
    </div>}
    {sources.length > 1 && <div role="radiogroup" aria-label="Video source" className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs font-medium text-muted-foreground">Source</span>
      {sources.map((item, index) => <button key={index} type="button" role="radio" aria-checked={index === choice} title={item.label}
        className={"min-h-9 rounded-md px-3 text-xs font-semibold tabular-nums transition-colors " +
          (index === choice ? "bg-primary text-primary-foreground" : "bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/10")}
        onClick={() => {
          if (index === choice) return;
          rememberPosition();
          clearStall();
          setChoice(index);
        }}>{sourceLabel(item, index)}</button>)}
    </div>}
  </div>;
}
