import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Download, ExternalLink, Play, RefreshCw, SkipForward, TriangleAlert } from "lucide-react";
import { contentSourceLinks, directMediaFormat, episodeSourceLinks, isDirectFileLink, isResolvableDownload, isResolvablePlayer, PLAYBACK_HANDOFF_TTL_MS } from "@/shared/lib/watchSources";
import { usePlayableOptions } from "@/frontend/features/watch/usePlayableOptions";
import { useWatchSources, watchSourcesQueryKey } from "@/frontend/features/watch/useWatchSources";
import { fetchWithAuth } from "@/frontend/api/http";
import { getHostHealth, searchWatchLinks } from "@/frontend/api";
import type { DetailWatchProps } from "./DeferredWatchSources";
import { cn } from "@/shared/utils/cn";
import type { ContentWatchSources, ResolvedDownload, WatchSearchScope, WatchSourceLink } from "@/shared/types/watchSources";
import { Button } from "@/frontend/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/frontend/components/ui/tabs";
import AlternateWatchPlayers, { alternateWatchUrls, watchPlayerOpensAds } from "./AlternateWatchPlayers";
import InlineWatchOption, { playableFiles, type InlinePlayback } from "@/frontend/features/player/InlineWatchOption";
import { hostScore } from "./hostScore";
import { useWorkingWatchLinks } from "@/frontend/features/watch/useWorkingWatchLinks";
import ResolveDownloadButton, { fileSpecs } from "@/frontend/features/downloads/ResolveDownloadButton";
import { WatchSpecChips } from "./WatchMetaChips";
import WatchSearchProgress from "./WatchSearchProgress";
import ChoiceChips from "./ChoiceChips";
import { isTvBrowser } from "@/frontend/features/player/tvPlayback";
import { playbackServerScores } from "@/frontend/features/player/watchProgress";
import WatchSourceCard, { CheckingMoreCard } from "./WatchSourceCard";

function searchedAgo(at: string) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60_000));
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

interface EpisodeGroup { key: string; label: string; order: number[]; links: WatchSourceLink[] }


/** Bucket series links by episode (then ranges, season packs, full series) in viewing order. */
function groupByEpisode(links: WatchSourceLink[], seasonSelected: boolean): EpisodeGroup[] {
  const groups = new Map<string, EpisodeGroup>();
  for (const link of links) {
    const season = link.season ?? 0;
    const prefix = seasonSelected ? "" : `S${season} · `;
    const [key, label, order] =
      link.scope === "episode" && link.episode !== null ? [`e:${season}:${link.episode}`, seasonSelected ? `Episode ${link.episode}` : `${prefix}E${link.episode}`, [season, 0, link.episode, 0]] :
      link.scope === "episode-range" && link.episode !== null ? [`r:${season}:${link.episode}:${link.episodeEnd}`, `${seasonSelected ? "Episodes " : `${prefix}E`}${link.episode}–${link.episodeEnd}`, [season, 0, link.episode, 1]] :
      link.scope === "season" ? [`p:${season}`, seasonSelected ? "Season pack" : `Season ${season} pack`, [season, 1, 0, 0]] :
      ["series", "Complete series", [Number.MAX_SAFE_INTEGER, 2, 0, 0]];
    const group = groups.get(key) ?? { key, label, order, links: [] };
    group.links.push(link);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => {
    for (let index = 0; index < a.order.length; index += 1) {
      if (a.order[index] !== b.order[index]) return a.order[index] - b.order[index];
    }
    return 0;
  });
}

function LinkList({ links, groupBy, className, renderLink }: {
  links: WatchSourceLink[]; groupBy: ((links: WatchSourceLink[]) => EpisodeGroup[]) | null; className: string;
  renderLink: (link: WatchSourceLink, grouped: boolean) => ReactNode;
}) {
  const groups = groupBy ? groupBy(links) : [];
  if (groups.length < 2) return <ul className={className}>{links.map((link) => renderLink(link, false))}</ul>;
  return <div className="space-y-5">{groups.map((group) => <section key={group.key}>
    <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
      {group.label}<span className="text-xs font-normal tabular-nums text-muted-foreground">{group.links.length}</span>
    </h4>
    <ul className={className}>{group.links.map((link) => renderLink(link, true))}</ul>
  </section>)}</div>;
}

export default function DetailWatchSection({ contentId, contentType, title, releaseYear, season, episode, seasonGuide = [] }: DetailWatchProps) {
  const client = useQueryClient();
  const saved = useWatchSources(contentId, contentType);
  const [directPlayer, setDirectPlayer] = useState<InlinePlayback | null>(null);
  const [tab, setTab] = useState<string>("watch");
  const [tv] = useState(() => isTvBrowser());
  const root = useRef<HTMLDivElement>(null);
  const playerPanel = useRef<HTMLDivElement>(null);
  const playInline = (selection: InlinePlayback) => { setPendingScope(null); setDirectPlayer(selection); };
  const closePlayer = () => { setDirectPlayer(null); };
  const playButton = (selection: InlinePlayback, server: number, quality?: string | null) =>
    <Button type="button" className="min-h-10 gap-1.5 px-3" onClick={() => playInline(selection)}
      aria-label={`Play Server ${server} here${quality ? ` · ${quality}` : ""}`}
      aria-pressed={directPlayer?.key === selection.key}><Play className="h-4 w-4 fill-current" aria-hidden="true" />Play here</Button>;
  const [progress, setProgress] = useState("Finding your next play…");
  const [stopped, setStopped] = useState(false);
  const [catalogProgress, setCatalogProgress] = useState<{ completed: number; total: number }>();
  const regularSeasons = seasonGuide.filter((item) => item.season_number > 0 && item.episode_count > 0);
  const firstSeason = season ?? (regularSeasons.length ? Math.min(...regularSeasons.map((item) => item.season_number)) : undefined);
  const firstEpisode = episode ?? (seasonGuide.some((item) => item.season_number === firstSeason && item.episode_count > 0) ? 1 : undefined);
  const [selectedSeason, setSeason] = useState(firstSeason === undefined ? "all" : String(firstSeason));
  const [selectedEpisode, setEpisode] = useState(firstEpisode === undefined ? "all" : String(firstEpisode));
  const identity = { contentId, contentType };
  const searchKey = ["watch-source-search", contentType, contentId, selectedSeason, selectedEpisode];
  const selection: Partial<WatchSearchScope> = selectedSeason === "all" ? {} : {
    season: Number(selectedSeason),
    ...(selectedEpisode === "all" ? {} : { episode: Number(selectedEpisode) }),
  };
  // Streamed search results are merged into the saved snapshot; a scoped (season or
  // episode) search must not drop rows the snapshot holds for other episodes.
  const mergeContent = (content: ContentWatchSources, scoped: boolean) => {
    // A slower saved read must never overwrite freshly imported rows.
    void client.cancelQueries({ queryKey: watchSourcesQueryKey(contentId, contentType) });
    client.setQueryData<ContentWatchSources>(watchSourcesQueryKey(contentId, contentType), (previous) => {
      if (!previous || !scoped) return content;
      const sources = new Map(previous.sources.map((source) => [source.sourcePage, source]));
      for (const source of content.sources) {
        const current = sources.get(source.sourcePage);
        if (!current?.checkedAt || (source.checkedAt && source.checkedAt >= current.checkedAt)) {
          sources.set(source.sourcePage, source);
        }
      }
      return { ...content, sources: [...sources.values()] };
    });
  };
  // "Search again" bypasses the server's recent-search cache once.
  const forceSearch = useRef(false);
  const search = useQuery({
    queryKey: searchKey,
    queryFn: ({ signal }) => { const force = forceSearch.current; forceSearch.current = false; return searchWatchLinks({ ...identity, ...selection }, (event) => {
      if (signal.aborted) return;
      if (event.type === "progress") {
        setProgress(event.message);
        if (event.total && event.completed !== undefined) setCatalogProgress({ total: event.total, completed: event.completed });
      }
      const content = event.type === "content" ? event.content : event.type === "complete" ? event.result.content : null;
      if (content && (content.sources.length || (event.type === "complete" && event.result.status === "not_found"))) mergeContent(content, selection.season !== undefined);
    }, signal, force); },
    enabled: !stopped, staleTime: 120_000, retry: false, refetchOnWindowFocus: false,
  });
  const links = useMemo(() => contentSourceLinks(saved.data), [saved.data]);
  const seasons = [...new Set([...seasonGuide.map((item) => item.season_number), ...links.flatMap((link) => link.season === null ? [] : [link.season])])].sort((a, b) => a - b);
  if (season !== undefined && !seasons.includes(season)) seasons.push(season);
  const episodeCount = seasonGuide.find((item) => String(item.season_number) === selectedSeason)?.episode_count ?? 0;
  const episodes = [...new Set([...Array.from({ length: episodeCount }, (_, i) => i + 1), ...links.filter((link) => String(link.season) === selectedSeason)
    .flatMap((link) => link.scope === "episode" && link.episode !== null ? [link.episode] : [])])].sort((a, b) => a - b);
  if (episode !== undefined && String(season) === selectedSeason && !episodes.includes(episode)) episodes.push(episode);
  const byQuality = (rows: WatchSourceLink[]) => rows.map((link, index) => ({ link, index }))
    .sort((a, b) => (b.link.resolution ?? 0) - (a.link.resolution ?? 0) || a.index - b.index).map(({ link }) => link);
  const filtered = selectedSeason === "all" ? links : selectedEpisode === "all" ? links.filter((link) => String(link.season) === selectedSeason) :
    episodeSourceLinks(links, Number(selectedSeason), Number(selectedEpisode)).filter((link) => link.scope === "episode");
  const directoryKey = ["directory-files", contentType, contentId, selectedSeason, selectedEpisode];
  const canSearchDirectory = contentType === "movie" || (selectedSeason !== "all" && selectedEpisode !== "all");
  const directory = useQuery({
    queryKey: directoryKey,
    enabled: !stopped && canSearchDirectory,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ id: String(contentId), type: contentType });
      if (contentType === "tv") { params.set("season", selectedSeason); params.set("episode", selectedEpisode); }
      const response = await fetchWithAuth(`/api/watch-sources/files?${params}`, { signal });
      if (!response.ok) return [];
      const { files } = await response.json() as { files: ResolvedDownload[] };
      return files;
    },
    staleTime: 60_000, retry: false, refetchOnWindowFocus: false,
  });
  const [fileClock, setFileClock] = useState(Date.now);
  const directoryFiles = (directory.data ?? []).filter((file) => !file.expiresAt || Date.parse(file.expiresAt) > fileClock + 5000);
  // Some Chromium builds decode Matroska. Only try a small number of AVC/AAC
  // candidates after the usual file types. The browser must prove audio and video.
  const directoryWatch = [
    ...directoryFiles.filter(file => ["video/mp4", "video/webm"].includes(file.contentType)),
    ...directoryFiles.filter(file => file.contentType === "video/x-matroska" &&
      /\b(?:x264|h[. -]?264|avc)\b/i.test(file.filename) && /\bAAC\b/i.test(file.filename)).slice(0, 2),
  ];
  const hosts = [...new Set(filtered.map((link) => link.host.toLowerCase()))].sort();
  const health = useQuery({
    queryKey: ["watch-host-health", hosts],
    queryFn: ({ signal }) => getHostHealth(hosts, signal),
    enabled: hosts.length > 0, staleTime: 300_000, retry: false, refetchOnWindowFocus: false,
  });
  // Verify the open tab's kind of link first; the other tab's links follow.
  const working = useWorkingWatchLinks(filtered, identity, stopped, health.data, tab === "download" ? "download" : "watch");
  const confirmed = working.confirmed.map(({ link }) => link);
  const evidence = new Map(working.confirmed.map(({ link, check }) => [link.id, check]));
  const browserFiles = new Map(working.confirmed.flatMap(({ link, check }) => {
    const files = playableFiles(check.downloads);
    return files.length ? [[link.id, files] as const] : [];
  }));
  const watchable = (link: WatchSourceLink) => (link.scope === "movie" || link.scope === "episode") && !!(browserFiles.has(link.id) || directMediaFormat(link.url) || isResolvablePlayer(link));
  const candidates = byQuality(confirmed).filter(watchable);
  const directoryScope = contentType === "movie" ? "movie" : `episode:${selectedSeason}:${selectedEpisode}`;
  const directoryOptions = new Map(directoryWatch.map((file): [string, InlinePlayback] =>
    [file.url, { key: file.url, scope: directoryScope, host: new URL(file.url).hostname, files: file.contentType === "video/x-matroska"
      ? [{ url: file.url, label: file.filename, format: "mkv", expiresAt: file.expiresAt ?? undefined }]
      : playableFiles([file]) }],
  ));
  const savedOptions = new Map(candidates.flatMap((link): [string, InlinePlayback][] => {
    if (link.scope === "episode" && (link.season == null || link.episode == null)) return [];
    const files = browserFiles.get(link.id);
    const check = evidence.get(link.id);
    const resolved = check?.playable;
    const download = !!files && (isResolvableDownload(link) || isDirectFileLink(link.url));
    if (!files && !resolved) return [];
    return [[link.id, {
      key: link.id,
      scope: link.scope === "movie" ? "movie" : `episode:${link.season}:${link.episode}`,
      host: link.host,
      files: files ?? (check && Date.parse(check.checkedAt) + PLAYBACK_HANDOFF_TTL_MS > Date.now() ? check.playbackSources : undefined),
      saved: resolved || download ? { ...identity, linkId: link.id, download } : undefined,
    }]];
  }));
  const verification = usePlayableOptions([
    ...Array.from(savedOptions.values(), (option) => ({ ...option, checkedAt: evidence.get(option.key)!.checkedAt })),
    ...directoryWatch.map((file) => ({ ...directoryOptions.get(file.url)!, checkedAt: file.checkedAt })),
  ], tab === "watch" && !stopped);
  const watch = candidates.filter((link) => verification.playable.has(link.id));
  const verifiedDirectory = directoryWatch.filter((file) => verification.playable.has(file.url));
  // Ordered best quality first; the player falls back through this list on failure.
  const scores = playbackServerScores();
  const reliability = (host = "") => {
    const local = scores.get(host);
    const recent = hostScore(health.data, host).rate;
    return local === undefined ? recent : 0.75 * local + 0.25 * recent;
  };
  const playbackOptions = [...verification.playable.values()].sort((a, b) =>
    reliability(b.host) - reliability(a.host));
  // Next episode: the following episode of this season, else the first of the next season.

  const playing = directPlayer?.scope.match(/^episode:(\d+):(\d+)$/);
  const next = (() => {
    if (!playing) return null;
    const [currentSeason, currentEpisode] = [Number(playing[1]), Number(playing[2])];
    const count = seasonGuide.find((item) => item.season_number === currentSeason)?.episode_count ?? 0;
    if (currentEpisode < count) return { season: currentSeason, episode: currentEpisode + 1 };
    const following = seasonGuide.find((item) => item.season_number === currentSeason + 1 && item.episode_count > 0);
    return following ? { season: following.season_number, episode: 1 } : null;
  })();
  const nextKey = next ? `episode:${next.season}:${next.episode}` : null;
  // After "Next episode", start that episode's best option as soon as it is verified.
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const goToNext = () => {
    if (!next) return;
    setStopped(false);
    setSeason(String(next.season)); setEpisode(String(next.episode)); setCatalogProgress(undefined);
    setDirectPlayer(null); setPendingScope(nextKey);
  };
  const nextPlayback = pendingScope ? playbackOptions.find((option) => option.scope === pendingScope) : undefined;
  if (!directPlayer && nextPlayback) {
    setPendingScope(null);
    setDirectPlayer(nextPlayback);
  }
  const alternateProps = { title, releaseYear, id: contentId, type: contentType, season: selectedSeason, episode: selectedEpisode };
  const otherLinks = [...new Set([...working.confirmed.flatMap(({ link, check }) =>
    !verification.playable.has(link.id) && check.watchUrl?.startsWith("https://") ? [check.watchUrl] : []),
    ...alternateWatchUrls(alternateProps)])];
  const downloads = byQuality(confirmed).filter((link) => (isResolvableDownload(link) || isDirectFileLink(link.url)) &&
    evidence.get(link.id)?.downloads.some((file) => !file.expiresAt || Date.parse(file.expiresAt) > fileClock + 5000));
  useEffect(() => {
    const files = [...directoryFiles, ...working.confirmed.flatMap(({ check }) => check.downloads)];
    const expiry = Math.min(...files.flatMap((file) => file.expiresAt && Date.parse(file.expiresAt) > fileClock + 5000 ?
      [Date.parse(file.expiresAt) - 5000] : []));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => setFileClock(Date.now()), Math.max(1, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [fileClock, directoryFiles, working.confirmed]);
  const watchCount = verification.playable.size;
  const downloadCount = downloads.length + directoryFiles.length;
  const readyCount = tab === "watch" ? watchCount : downloadCount;
  const busy = verification.checking || working.isChecking || search.isFetching || directory.isFetching;
  // Only problems get a line of copy; a finished search speaks through the results.
  const notice = stopped ? "Search stopped. Available links are shown below." : search.isError ? "Couldn’t finish the search. Give it another go." :
    search.data?.status === "partial" && !readyCount ? "Search coverage was limited. You can search again." :
    search.data?.status === "busy" ? "Fresh links are on the way. Check back shortly." : null;
  const tabs = [
    { value: "watch", label: "Watch", Icon: Play, count: watchCount },
    { value: "download", label: "Download", Icon: Download, count: downloadCount },
  ] as const;
  useEffect(() => {
    if (!tv) return;
    root.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
  }, [tv]);
  useEffect(() => {
    if (directPlayer) playerPanel.current?.scrollIntoView?.({ block: "nearest" });
  }, [directPlayer]);
  const groupBy = contentType === "tv" ? (rows: WatchSourceLink[]) => groupByEpisode(rows, selectedSeason !== "all") : null;
  return <div ref={root} data-vaul-no-drag data-lenis-prevent className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-3 pb-4 sm:px-5">
    <div className="sticky top-0 z-10 -mx-3 mb-3 border-b border-border/60 bg-background/95 px-3 py-2 backdrop-blur sm:-mx-5 sm:px-5">
      <div className="flex items-center gap-3">
        {busy ? <WatchSearchProgress found={readyCount}
          phase={working.isChecking || verification.checking ? "check" : search.isFetching ? "search" : "files"}
          label={verification.checking ? "Testing video playback…" : working.isChecking ? "Making sure the links work…" : search.isFetching ? progress : "Checking additional files…"}
          value={working.isChecking ? working.checkedCount : search.isFetching ? catalogProgress?.completed : undefined}
          max={working.isChecking ? working.totalCount : search.isFetching ? catalogProgress?.total : undefined} /> :
          <div aria-live="polite" className="min-w-0 flex-1 text-sm">
            {working.isError && !stopped && !readyCount ? <p className="flex items-center gap-2 text-amber-500"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />Couldn’t check every link. Give it another go.</p> :
              notice ? <p className={cn("flex items-center gap-2", stopped ? "text-muted-foreground" : "text-amber-500")}>{!stopped && <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />}{notice}</p> :
              <p className="flex items-center gap-2 text-muted-foreground">
                {readyCount > 0 && <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />}
                <span><span className="font-semibold tabular-nums text-foreground">{readyCount}</span> {readyCount === 1 ? "verified option" : "verified options"}
                  {search.data?.cached && search.data.searchedAt && <span className="text-muted-foreground/70"> · searched {searchedAgo(search.data.searchedAt)}</span>}
                  {!!search.data?.skipped?.length && <span className="text-muted-foreground/70"> · {search.data.skipped.length} offline source{search.data.skipped.length === 1 ? "" : "s"} skipped</span>}</span></p>}
          </div>}
        <div className="flex shrink-0 items-center gap-1">
          {!stopped && busy && <Button type="button" variant="ghost" size="sm" className="min-h-9 text-xs" onClick={() => {
            setStopped(true);
            void client.cancelQueries({ queryKey: directoryKey, exact: true });
            void client.cancelQueries({ queryKey: searchKey, exact: true });
          }}>Stop search</Button>}
          <Button type="button" variant="outline" size="icon" aria-label="Search again" title="Search again" className="h-9 w-9 shrink-0 rounded-full" disabled={search.isFetching} onClick={() => { setStopped(false); setCatalogProgress(undefined); forceSearch.current = true; working.refresh(); verification.refresh(); void search.refetch(); if (canSearchDirectory) void directory.refetch(); }}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
    {contentType === "tv" && <div className="mb-2 space-y-1">
      <ChoiceChips label="Season" value={selectedSeason} onChange={(value) => { setSeason(value); setEpisode("all"); closePlayer(); setPendingScope(null); setCatalogProgress(undefined); }}
        options={[{ value: "all", label: "All seasons" }, ...seasons.map((value) => ({ value: String(value), label: value === 0 ? "Specials" : `Season ${value}` }))]} />
      {selectedSeason !== "all" && <ChoiceChips compact label="Episode" value={selectedEpisode} onChange={(value) => { setEpisode(value); closePlayer(); setPendingScope(null); setCatalogProgress(undefined); }}
        options={[{ value: "all", label: "All & packs", title: "All episodes and season packs" }, ...episodes.map((value) => ({ value: String(value), label: String(value), title: `Episode ${value}` }))]} />}
    </div>}
    <Tabs value={tab} activationMode={tv ? "manual" : "automatic"} onValueChange={(value) => { setTab(value); closePlayer(); setPendingScope(null); }}>
      <TabsList aria-label="Link type" className="grid h-12 w-full grid-cols-2 rounded-xl bg-foreground/[0.04] p-1 ring-1 ring-inset ring-border/60">
        {tabs.map(({ value, label, Icon, count }) => <TabsTrigger key={value} value={value} className="group min-h-10 gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-md">
          <Icon className="h-4 w-4 group-data-[state=active]:text-primary" aria-hidden="true" />{label}
          {count > 0 && <span className="min-w-5 rounded-full bg-foreground/10 px-1.5 text-[11px] font-semibold tabular-nums group-data-[state=active]:bg-primary group-data-[state=active]:text-primary-foreground">{count}</span>}
        </TabsTrigger>)}
      </TabsList>
      <TabsContent value="watch" className="mt-3">
        {directPlayer && <div ref={playerPanel} className="mb-4 scroll-mt-24 space-y-2">
          <InlineWatchOption key={directPlayer.key} title={title} selected={directPlayer} alternatives={playbackOptions} onUnavailable={verification.reject} onClose={closePlayer}
            progressKey={`${contentType}:${contentId}:${directPlayer.scope}`}
            next={next ? { label: `S${next.season} E${next.episode}`, start: goToNext } : undefined} />
          {next && <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={goToNext}>
            <SkipForward className="h-4 w-4" aria-hidden="true" />Next episode · S{next.season} E{next.episode}</Button>}
        </div>}
        {!directPlayer && pendingScope && <p role="status" className="mb-4 text-sm text-muted-foreground">
          {busy ? "Finding a working stream for the next episode…" : watchCount ? "Choose a server for the next episode." : "No in-app streams found for the next episode."}
        </p>}
        {!busy && !watchCount && !pendingScope && <p className="mb-4 text-sm text-muted-foreground">
          {canSearchDirectory ? "No in-app streams found. Try searching again." : "Choose a season and episode to find more streams."}
        </p>}
        <ul aria-label="Watch servers" className="space-y-2">
          {watch.map((link, index) => <WatchSourceCard key={link.id} server={index + 1} link={link}
            actions={playButton(verification.playable.get(link.id)!, index + 1, link.quality)} />)}
          {verifiedDirectory.map((file, index) => {
            const server = watch.length + index + 1;
            const specs = fileSpecs(file);
            const quality = specs.find((spec) => /^\d{3,4}p$/i.test(spec));
            return <WatchSourceCard key={file.url} server={server}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <WatchSpecChips specs={specs} />
                {playButton(verification.playable.get(file.url)!, server, quality)}
              </div>
            </WatchSourceCard>;
          })}
        </ul>
        {otherLinks.length > 0 && <details key={directoryScope} className="mt-3 rounded-xl border border-border/70 px-3 text-sm">
          <summary className="cursor-pointer py-3 font-medium">Other links</summary>
          <p className="mb-2 text-xs text-muted-foreground">External players open in a new tab. Playback is unverified and some sites show ads.</p>
          <ul className="grid gap-x-4 pb-2 sm:grid-cols-2">{otherLinks.map((url) => <li key={url} className="min-w-0">
            <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
              className="flex min-h-11 items-center gap-2 border-t border-border/50 text-sm hover:text-primary">
              <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{new URL(url).hostname}</span>
              {watchPlayerOpensAds(url) && <span className="ml-auto text-xs text-muted-foreground">Ad-supported</span>}
            </a>
          </li>)}</ul>
        </details>}
      </TabsContent>
      <TabsContent value="download" className="mt-3">
        {directoryFiles.length > 0 && <ul className="mb-3 space-y-2">{directoryFiles.map((file, index) => <WatchSourceCard key={file.url} server={index + 1}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 basis-32"><WatchSpecChips specs={["Direct file", ...fileSpecs(file)]} /></div>
            <div className="flex shrink-0">
              <a className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[0_6px_18px_hsl(0_0%_0%/0.2)] transition-colors duration-200 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background" href={file.url}
                target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" download><Download className="h-4 w-4" aria-hidden="true" />Download</a>
            </div>
          </div>
        </WatchSourceCard>)}</ul>}
        {downloads.length > 0 && <LinkList links={downloads} groupBy={groupBy} className="space-y-2" renderLink={(link, grouped) =>
          <WatchSourceCard key={link.id} server={directoryFiles.length + downloads.indexOf(link) + 1}>
            <ResolveDownloadButton key={evidence.get(link.id)!.checkedAt} initialFiles={evidence.get(link.id)!.downloads}
              onUnavailable={() => working.reject(link)} hideScope={grouped} link={link} identity={identity} />
          </WatchSourceCard>} />}
        {busy && <ul className="mt-3"><CheckingMoreCard checked={working.isChecking ? working.checkedCount : undefined} total={working.isChecking ? working.totalCount : undefined} /></ul>}
        {!busy && !directoryFiles.length && !downloads.length && <p className="rounded-xl border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">No downloads just yet. Try again soon.</p>}
        <AlternateWatchPlayers {...alternateProps} />
      </TabsContent>
    </Tabs>
  </div>;
}
