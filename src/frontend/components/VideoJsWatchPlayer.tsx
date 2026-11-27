"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Video, VideoPlayer, VideoSkin } from "@videojs/react/video";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import "@videojs/react/video/skin.css";
import type { DirectMediaSource } from "@/shared/types/watchSources";

export default function VideoJsWatchPlayer({ title, sources }: { title: string; sources: DirectMediaSource[] }) {
  const [choice, setChoice] = useState(0);
  const [manifestUrl, setManifestUrl] = useState<{ text: string; url: string }>();
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const resume = useRef<{ time: number; paused: boolean; muted: boolean; volume: number; rate: number } | null>(null);
  const source = sources[choice];
  const playlist = source?.hlsPlaylist;
  useEffect(() => {
    if (!playlist) return;
    const url = URL.createObjectURL(new Blob([playlist], { type: "application/vnd.apple.mpegurl" }));
    const ready = setTimeout(() => setManifestUrl({ text: playlist, url }), 0);
    return () => { clearTimeout(ready); URL.revokeObjectURL(url); };
  }, [playlist]);

  if (!source) return null;
  const src = playlist ? (manifestUrl?.text === playlist ? manifestUrl.url : undefined) : source.url;
  const props = {
    ref: video,
    playsInline: true,
    preload: "metadata" as const,
    "aria-label": title,
    onError: () => setFailed(true),
    onLoadedMetadata: () => {
      const position = resume.current;
      const element = video.current;
      if (!position || !element) return;
      resume.current = null;
      element.muted = position.muted;
      element.volume = position.volume;
      element.playbackRate = position.rate;
      if (Number.isFinite(position.time) && position.time < element.duration) element.currentTime = position.time;
      if (!position.paused) void element.play().catch(() => {});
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
    {sources.length > 1 && <label className="flex flex-wrap items-center gap-2 text-sm">
      Video quality
      <select className="min-h-11 rounded-lg border border-border bg-card px-3" value={choice} onChange={(event) => {
        const element = video.current;
        if (element) resume.current = { time: element.currentTime, paused: element.paused,
          muted: element.muted, volume: element.volume, rate: element.playbackRate };
        setFailed(false);
        setChoice(Number(event.target.value));
      }}>
        {sources.map((item, index) => <option key={index} value={index}>
          {item.label.match(/\b(?:\d{3,4}p|[48]K)\b/i)?.[0] || (index === 0 && item.format === "hls" ? "Auto" : `Option ${index + 1}`)}
        </option>)}
      </select>
    </label>}
    {failed && <p role="alert" className="text-sm text-muted-foreground">This stream couldn’t play. Try another quality or watch option.</p>}
  </div>;
}
