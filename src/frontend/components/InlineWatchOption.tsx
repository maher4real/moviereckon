import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DirectMediaSource, ResolvedDownload, WatchSourceIdentity } from "@/shared/types/watchSources";
import { resolveDownloadLink, resolveWatchLink } from "@/frontend/lib/mongodbClient";
import { Button } from "./ui/button";
import LoadingIndicator from "./LoadingIndicator";
import { fileDetails } from "./ResolveDownloadButton";
import type { PlaybackPosition } from "./VideoJsWatchPlayer";
import { clearProgress, formatClock, playbackServerScores, playerPrefs, recordPlaybackResult, resumePoint, saveProgress, savePlayerPrefs } from "@/frontend/lib/watchProgress";
import { detectMediaSupport, planPlayback } from "@/frontend/lib/tvPlayback";

const UP_NEXT_SECONDS = 10;

const VideoJsWatchPlayer = lazy(() => import("./VideoJsWatchPlayer"));

export interface InlinePlayback {
  key: string;
  scope: string;
  host?: string;
  files?: DirectMediaSource[];
  saved?: WatchSourceIdentity & { linkId: string; download?: boolean };
}

export function playableFiles(files: ResolvedDownload[]): DirectMediaSource[] {
  return files.flatMap((file) => {
    const format = file.contentType === "video/mp4" ? "mp4" : file.contentType === "video/webm" ? "webm" : null;
    return format ? [{ url: file.url, label: fileDetails(file), format, expiresAt: file.expiresAt ?? undefined }] : [];
  });
}

export default function InlineWatchOption({ title, selected, alternatives, onClose, progressKey, next, external = [] }: {
  title: string;
  selected: InlinePlayback;
  alternatives: InlinePlayback[];
  onClose: () => void;
  /** Identifies this title or episode for resume-where-you-left-off on this device. */
  progressKey?: string;
  /** Offered with a countdown when playback reaches the end. */
  next?: { label: string; start: () => void };
  /** The sources' own players, offered when no stream plays inside the app. */
  external?: Array<{ href: string; label: string }>;
}) {
  const [attempt, setAttempt] = useState({ option: selected, run: 0, refreshed: false, version: 0,
    excluded: [] as string[], retryUrl: undefined as string | undefined, backup: [] as DirectMediaSource[] });
  const [exhausted, setExhausted] = useState(false);
  // What this browser can play: TV browsers without Media Source Extensions get
  // native HLS where a stream allows it, and skip the rest straight away.
  const [support] = useState(() => detectMediaSupport());
  const [browserLimited, setBrowserLimited] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  const attemptedOptions = useRef(new Set<string>([selected.key]));
  const handled = useRef<typeof attempt | null>(null);
  // Resume where this device left off, with the viewer's usual volume and speed.
  // The viewer asked to play, so start as soon as the first source is ready.
  const [resume, setResume] = useState(() => progressKey ? resumePoint(progressKey) : null);
  const position = useRef<PlaybackPosition | null>(null);
  if (position.current === null) position.current = { time: resume?.time ?? 0, paused: false, ...playerPrefs() };
  const [upNext, setUpNext] = useState<number | null>(null);
  const [switched, setSwitched] = useState(0);
  const { option, refreshed, retryUrl, run, version, excluded, backup } = attempt;

  const resolved = useQuery({
    queryKey: ["in-app-playback", option.key, option.saved, refreshed, run],
    queryFn: async ({ signal }) => {
      const saved = option.saved;
      let sources = option.files ?? [];
      if (saved && (refreshed || !option.files)) {
        const identity = { contentId: saved.contentId, contentType: saved.contentType };
        try {
          sources = saved.download ? playableFiles(await resolveDownloadLink(identity, saved.linkId, signal)) :
            await resolveWatchLink(identity, saved.linkId, signal, true);
        } catch (error) {
          if (signal.aborted || !backup.length) throw error;
          sources = [];
        }
      }
      const cutoff = Date.now() + 5_000;
      const fresh = [...sources, ...backup].filter((source) => !source.expiresAt || Date.parse(source.expiresAt) > cutoff);
      return fresh.filter((source, index) => fresh.findIndex((candidate) => candidate.url === source.url) === index);
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const plan = planPlayback((resolved.data ?? []).filter((source) => source.url === retryUrl || !excluded.includes(source.url)), support);
  const sources = plan.sources;

  function recover(failedUrl?: string) {
    if (handled.current === attempt) return;
    handled.current = attempt;
    if (plan.unsupported) setBrowserLimited(true);
    if (failedUrl) setMediaFailed(true);
    if (failedUrl || resolved.isError || (resolved.isSuccess && !resolved.data.length)) recordPlaybackResult(option.host, false);
    const rejected = failedUrl ? [...excluded, failedUrl] : excluded;
    const expiredFile = !failedUrl && resolved.isSuccess && !resolved.data.length && !!option.files?.length;
    if (option.saved && !refreshed && (failedUrl || expiredFile)) {
      const backup = sources.filter((source) => source.url !== failedUrl);
      setAttempt({ ...attempt, refreshed: true, excluded: rejected, retryUrl: failedUrl, backup, version: version + 1 });
      return;
    }
    if (failedUrl && sources.some((source) => source.url !== failedUrl)) {
      setAttempt({ ...attempt, excluded: rejected, retryUrl: undefined, version: version + 1 });
      setSwitched((count) => count + 1);
      return;
    }
    const scores = playbackServerScores();
    const next = alternatives.filter((candidate) =>
      candidate.scope === selected.scope && !attemptedOptions.current.has(candidate.key),
    ).sort((a, b) => (scores.get(b.host ?? "") ?? 0.5) - (scores.get(a.host ?? "") ?? 0.5))[0];
    if (next) {
      attemptedOptions.current.add(next.key);
      setAttempt({ option: next, run, refreshed: false, excluded: rejected, retryUrl: undefined, backup: [], version: version + 1 });
      setSwitched((count) => count + 1);
    } else {
      setExhausted(true);
    }
  }

  const playNext = () => { setUpNext(null); next?.start(); };
  const startNext = useEffectEvent(playNext);
  const counting = upNext !== null;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setUpNext((left) => left === null ? null : left - 1), 1000);
    return () => clearInterval(timer);
  }, [counting]);
  useEffect(() => { if (upNext !== null && upNext <= 0) startNext(); }, [upNext]);

  const recoverUnavailable = useEffectEvent(() => recover());
  const unavailable = !exhausted && !resolved.isFetching && (resolved.isError || (resolved.isSuccess && !sources.length));
  useEffect(() => {
    if (!unavailable) return;
    const timer = setTimeout(() => recoverUnavailable(), 0);
    return () => clearTimeout(timer);
  }, [unavailable, version]);

  return <div className="space-y-2">
    {exhausted ? <div role="alert" className="space-y-3 rounded-lg border border-border/60 p-3 text-sm">
      <p>{mediaFailed ? "The stream failed to load or stopped playing in this browser." :
        browserLimited ? "This browser can’t play these streams in the MovieReckon player." :
        "The providers didn’t return a playable stream for this title."} {external.length ? "The source’s own player may still work." : ""}</p>
      {external.length > 0 && <div className="flex flex-wrap gap-2">{external.slice(0, 3).map((item) => <a key={item.href} href={item.href}
        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
        className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
        Open in source player{external.length > 1 ? ` · ${item.label}` : ""}</a>)}</div>}
      <Button type="button" variant="outline" onClick={() => {
        attemptedOptions.current = new Set([selected.key]);
        setAttempt({ option: selected, run: run + 1, refreshed: !!selected.saved, excluded: [], retryUrl: undefined, backup: [], version: version + 1 });
        setExhausted(false);
        setBrowserLimited(false);
        setMediaFailed(false);
        setSwitched(0);
      }}>Retry playback</Button>
    </div> : sources.length ? <>
      {switched > 0 && <p role="status" className="text-xs text-amber-400">That stream stopped working, so playback switched to another verified source.</p>}
      {resume && <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        Resumed at <span className="font-semibold tabular-nums text-foreground">{formatClock(resume.time)}</span>
        <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => {
          if (position.current) position.current = { ...position.current, time: 0, paused: false };
          if (progressKey) clearProgress(progressKey);
          setResume(null);
          setAttempt((current) => ({ ...current, version: current.version + 1 }));
        }}>Start over</button>
      </p>}
      <Suspense fallback={<LoadingIndicator label="Opening player…" />}>
      <VideoJsWatchPlayer key={version} title={title} sources={sources} positionRef={position} onFailure={recover}
        onPlaybackStart={() => recordPlaybackResult(option.host, true)}
        onProgress={progressKey ? (time, duration) => saveProgress(progressKey, time, duration) : undefined}
        onPrefsChange={savePlayerPrefs}
        onEnded={() => {
          if (progressKey) clearProgress(progressKey);
          if (next) setUpNext(UP_NEXT_SECONDS);
        }} />
    </Suspense>
      {next && upNext !== null && <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/[0.07] p-3 text-sm">
        <span>Up next: <span className="font-semibold">{next.label}</span> in <span className="tabular-nums">{Math.max(0, upNext)}</span>s</span>
        <span className="ml-auto flex gap-2">
          <Button type="button" size="sm" onClick={playNext}>Play now</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setUpNext(null)}>Cancel</Button>
        </span>
      </div>}</> : <LoadingIndicator label={version ? "Trying another stream…" : "Preparing stream…"} />}
    <Button type="button" variant="ghost" onClick={onClose}>Close player</Button>
  </div>;
}
