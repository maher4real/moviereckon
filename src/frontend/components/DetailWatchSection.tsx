import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Download, Play, RefreshCw, SkipForward, TriangleAlert } from "lucide-react";
import { contentSourceLinks, directMediaFormat, episodeSourceLinks, isDirectFileLink, isResolvableDownload, isResolvablePlayer } from "@/shared/lib/watchSources";
import { useWatchSources, watchSourcesQueryKey } from "@/frontend/hooks/useWatchSources";
import { fetchWithAuth } from "@/frontend/lib/api/http";
import { getHostHealth, searchWatchLinks } from "@/frontend/lib/mongodbClient";
import type { DetailWatchProps } from "./DeferredWatchSources";
import { cn } from "@/shared/lib/utils";
import type { ContentWatchSources, ResolvedDownload, WatchSearchScope, WatchSourceLink } from "@/shared/types/watchSources";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import AlternateWatchPlayers from "./AlternateWatchPlayers";
import InlineWatchOption, { playableFiles, type InlinePlayback } from "./InlineWatchOption";
import { prewarmWatchLinks, useWorkingWatchLinks } from "@/frontend/hooks/useWorkingWatchLinks";
import ResolveDownloadButton, { fileDetails } from "./ResolveDownloadButton";
import { watchLinkScope } from "./WatchMetaChips";
import WatchSearchProgress from "./WatchSearchProgress";
import ChoiceChips from "./ChoiceChips";
import { isTvBrowser } from "@/frontend/lib/tvPlayback";
import WatchSourceCard, { CheckingMoreCard, SourceSiteLink } from "./WatchSourceCard";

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
  const [activePlayer, setActivePlayer] = useState<InlinePlayback | null>(null);
  const [tab, setTab] = useState<string>("watch");
  // On a TV remote, start focus somewhere useful and jump to "Play best" once it
  // exists, unless the viewer has already started moving around.
  const [tv] = useState(() => isTvBrowser());
  const root = useRef<HTMLDivElement>(null);
  const playBest = useRef<HTMLButtonElement>(null);
  const navigated = useRef(false);
  const playButton = (selection: InlinePlayback) =>
    <Button type="button" className="min-h-11 gap-2 px-5" onClick={() => setActivePlayer(selection)}
      aria-pressed={activePlayer?.key === selection.key}><Play className="h-4 w-4 fill-current" aria-hidden="true" />Play here</Button>;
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
  const directoryFiles = directory.data ?? [];
  const directoryWatch = directoryFiles.filter((file) => ["video/mp4", "video/webm"].includes(file.contentType));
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
  // "Play best" and fallbacks rank by quality; the visible list keeps the order
  // links were verified in, so cards append one by one without jumping.
  const watch = byQuality(confirmed).filter(watchable);
  const watchRows = confirmed.filter(watchable);
  const directoryScope = contentType === "movie" ? "movie" : `episode:${selectedSeason}:${selectedEpisode}`;
  const directoryOptions = new Map(directoryWatch.map((file): [string, InlinePlayback] =>
    [file.url, { key: file.url, scope: directoryScope, files: playableFiles([file]) }],
  ));
  const savedOptions = new Map(watch.flatMap((link): [string, InlinePlayback][] => {
    if (link.scope === "episode" && (link.season == null || link.episode == null)) return [];
    const files = browserFiles.get(link.id);
    const resolved = evidence.get(link.id)?.playable;
    const download = !!files && isResolvableDownload(link);
    if (!files && !resolved) return [];
    return [[link.id, {
      key: link.id,
      scope: link.scope === "movie" ? "movie" : `episode:${link.season}:${link.episode}`,
      files,
      saved: resolved || download ? { ...identity, linkId: link.id, download } : undefined,
    }]];
  }));
  // Ordered best quality first; the player falls back through this list on failure.
  const playbackOptions = [...savedOptions.values(), ...directoryOptions.values()];
  // "Play best" needs one title or episode, not a whole season's mix.
  const bestLink = contentType === "movie" || selectedEpisode !== "all" ? watch.find((link) => savedOptions.has(link.id)) : undefined;
  const best = bestLink ? savedOptions.get(bestLink.id) : contentType === "movie" || selectedEpisode !== "all" ? playbackOptions[0] : undefined;
  const fallbacks = best ? playbackOptions.filter((option) => option.scope === best.scope).length - 1 : 0;
  // Next episode: the following episode of this season, else the first of the next season.
  const playing = activePlayer?.scope.match(/^episode:(\d+):(\d+)$/);
  const next = (() => {
    if (!playing) return null;
    const [currentSeason, currentEpisode] = [Number(playing[1]), Number(playing[2])];
    const count = seasonGuide.find((item) => item.season_number === currentSeason)?.episode_count ?? 0;
    if (currentEpisode < count) return { season: currentSeason, episode: currentEpisode + 1 };
    const following = seasonGuide.find((item) => item.season_number === currentSeason + 1 && item.episode_count > 0);
    return following ? { season: following.season_number, episode: 1 } : null;
  })();
  const nextKey = next ? `episode:${next.season}:${next.episode}` : null;
  // Search and check the next episode in the background while this one plays.
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    if (!next || !nextKey || prefetched.current.has(nextKey)) return;
    prefetched.current.add(nextKey);
    const scope = { season: next.season, episode: next.episode };
    void client.prefetchQuery({
      queryKey: ["watch-source-search", contentType, contentId, String(next.season), String(next.episode)],
      staleTime: 120_000,
      queryFn: ({ signal }) => searchWatchLinks({ contentId, contentType, ...scope }, (event) => {
        const content = event.type === "content" ? event.content : event.type === "complete" ? event.result.content : null;
        if (content) mergeContent(content, true);
      }, signal),
    }).then(() => {
      const saved = client.getQueryData<ContentWatchSources>(watchSourcesQueryKey(contentId, contentType));
      prewarmWatchLinks(episodeSourceLinks(contentSourceLinks(saved), next.season, next.episode)
        .filter((link) => link.scope === "episode"), { contentId, contentType });
    });
  });
  // After "Next episode", start that episode's best option as soon as it is verified.
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const goToNext = () => {
    if (!next) return;
    setSeason(String(next.season)); setEpisode(String(next.episode)); setCatalogProgress(undefined);
    setActivePlayer(null); setPendingScope(nextKey);
  };
  if (pendingScope && !activePlayer && best?.scope === pendingScope) {
    setPendingScope(null);
    setActivePlayer(best);
  }
  const bestLabel = bestLink ? [bestLink.quality || "Standard", bestLink.codec].filter(Boolean).join(" · ") : "Direct file";
  const downloads = confirmed.filter((link) => isResolvableDownload(link) || isDirectFileLink(link.url));
  const readyCount = confirmed.length + directoryFiles.length;
  const busy = working.isChecking || search.isFetching || directory.isFetching;
  // Only problems get a line of copy; a finished search speaks through the results.
  const notice = stopped ? "Search stopped. Available links are shown below." : search.isError ? "Couldn’t finish the search. Give it another go." :
    search.data?.status === "partial" && !readyCount ? "Search coverage was limited. You can search again." :
    search.data?.status === "busy" ? "Fresh links are on the way. Check back shortly." : null;
  const tabs = [
    { value: "watch", label: "Watch", Icon: Play, rows: watchRows },
    { value: "download", label: "Download", Icon: Download, rows: downloads },
  ] as const;
  const offerBest = !!best && !activePlayer;
  useEffect(() => {
    if (!tv) return;
    root.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
  }, [tv]);
  useEffect(() => {
    if (tv && offerBest && !navigated.current) playBest.current?.focus();
  }, [tv, offerBest]);
  const groupBy = contentType === "tv" ? (rows: WatchSourceLink[]) => groupByEpisode(rows, selectedSeason !== "all") : null;
  // Inside an episode group the S/E chip only repeats the heading.
  const chipSkip = (link: WatchSourceLink, grouped: boolean) => grouped ? [watchLinkScope(link)] : [];
  return <div ref={root} onKeyDown={() => { navigated.current = true; }} className="min-h-0 overflow-y-auto px-5 pb-5 sm:px-6">
    <div className="sticky top-0 z-10 -mx-5 mb-4 border-b border-border/60 bg-background/95 px-5 py-4 backdrop-blur sm:-mx-6 sm:px-6">
      <div className="flex items-center gap-3">
        {busy ? <WatchSearchProgress found={readyCount}
          phase={working.isChecking ? "check" : search.isFetching ? "search" : "files"}
          label={working.isChecking ? "Making sure the links work…" : search.isFetching ? progress : "Checking additional files…"}
          value={working.isChecking ? working.checkedCount : search.isFetching ? catalogProgress?.completed : undefined}
          max={working.isChecking ? working.totalCount : search.isFetching ? catalogProgress?.total : undefined} /> :
          <div aria-live="polite" className="min-w-0 flex-1 text-sm">
            {working.isError && !stopped && !readyCount ? <p className="flex items-center gap-2 text-amber-500"><TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />Couldn’t check every link. Give it another go.</p> :
              notice ? <p className={cn("flex items-center gap-2", stopped ? "text-muted-foreground" : "text-amber-500")}>{!stopped && <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />}{notice}</p> :
              <p className="flex items-center gap-2 text-muted-foreground"><CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                <span><span className="font-semibold tabular-nums text-foreground">{readyCount}</span> {readyCount === 1 ? "working option" : "working options"} · all links verified
                  {search.data?.cached && search.data.searchedAt && <span className="text-muted-foreground/70"> · searched {searchedAgo(search.data.searchedAt)}</span>}
                  {!!search.data?.skipped?.length && <span className="text-muted-foreground/70" title={search.data.skipped.join(", ")}> · {search.data.skipped.length} offline source{search.data.skipped.length === 1 ? "" : "s"} skipped</span>}</span></p>}
          </div>}
        <div className="flex shrink-0 items-center gap-1">
          {!stopped && busy && <Button type="button" variant="ghost" size="sm" className="min-h-9 text-xs" onClick={() => {
            setStopped(true);
            void client.cancelQueries({ queryKey: directoryKey, exact: true });
            void client.cancelQueries({ queryKey: searchKey, exact: true });
          }}>Stop search</Button>}
          <Button type="button" variant="outline" size="icon" aria-label="Search again" title="Search again" className="h-9 w-9 shrink-0 rounded-full" disabled={search.isFetching} onClick={() => { setStopped(false); setCatalogProgress(undefined); forceSearch.current = true; working.refresh(); void search.refetch(); if (canSearchDirectory) void directory.refetch(); }}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
    {contentType === "tv" && <div className="mb-4 space-y-3">
      <ChoiceChips label="Season" value={selectedSeason} onChange={(value) => { setSeason(value); setEpisode("all"); setActivePlayer(null); setPendingScope(null); setCatalogProgress(undefined); }}
        options={[{ value: "all", label: "All seasons" }, ...seasons.map((value) => ({ value: String(value), label: value === 0 ? "Specials" : `Season ${value}` }))]} />
      {selectedSeason !== "all" && <ChoiceChips compact label="Episode" value={selectedEpisode} onChange={(value) => { setEpisode(value); setActivePlayer(null); setPendingScope(null); setCatalogProgress(undefined); }}
        options={[{ value: "all", label: "All & packs", title: "All episodes and season packs" }, ...episodes.map((value) => ({ value: String(value), label: String(value), title: `Episode ${value}` }))]} />}
    </div>}
    {best && !activePlayer && <div className="mb-4 flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/[0.07] p-3 sm:gap-4">
      <Button ref={playBest} type="button" className="min-h-12 shrink-0 gap-2 px-6 text-base font-semibold shadow-[0_6px_18px_hsl(0_0%_0%/0.2)] hover:shadow-[0_8px_24px_hsl(0_0%_0%/0.3)]" aria-label={`Play best: ${bestLabel}`}
        onClick={() => { setTab("watch"); setActivePlayer(best); }}>
        <Play className="h-5 w-5 fill-current" aria-hidden="true" />Play best
      </Button>
      <div className="min-w-0 text-sm">
        <p className="truncate font-semibold">{bestLabel} <span className="font-normal text-emerald-400">· verified</span></p>
        <p className="text-xs text-muted-foreground">
          {fallbacks > 0 ? `Switches to ${fallbacks} other option${fallbacks === 1 ? "" : "s"} if it fails` : "Best option found so far"}
          {working.isChecking && " · still checking more"}
        </p>
      </div>
    </div>}
    <Tabs value={tab} activationMode={tv ? "manual" : "automatic"} onValueChange={(value) => { setTab(value); setActivePlayer(null); }}>
      <TabsList aria-label="Link type" className="grid h-12 w-full grid-cols-2 rounded-xl bg-foreground/[0.04] p-1 ring-1 ring-inset ring-border/60">
        {tabs.map(({ value, label, Icon, rows }) => <TabsTrigger key={value} value={value} className="group min-h-10 gap-2 rounded-lg data-[state=active]:bg-card data-[state=active]:shadow-md">
          <Icon className="h-4 w-4 group-data-[state=active]:text-primary" aria-hidden="true" />{label}
          <span className="min-w-5 rounded-full bg-foreground/10 px-1.5 text-[11px] font-semibold tabular-nums group-data-[state=active]:bg-primary group-data-[state=active]:text-primary-foreground">{rows.length + (value === "watch" ? directoryWatch.length : directoryFiles.length)}</span>
        </TabsTrigger>)}
      </TabsList>
      {tabs.map(({ value: tab, Icon, rows }) => {
        const extra = tab === "watch" ? directoryWatch : directoryFiles;
        return <TabsContent key={tab} value={tab} className="mt-4">
          {tab === "watch" && activePlayer && <div className="mb-4 space-y-2">
            <InlineWatchOption key={activePlayer.key} title={title} selected={activePlayer} alternatives={playbackOptions} onClose={() => setActivePlayer(null)}
              progressKey={`${contentType}:${contentId}:${activePlayer.scope}`}
              external={watch.filter((link) => (link.scope === "movie" ? "movie" : `episode:${link.season}:${link.episode}`) === activePlayer.scope)
                .map((link) => ({ href: evidence.get(link.id)?.watchUrl || link.url, label: link.quality || "Standard" }))}
              next={next ? { label: `S${next.season} E${next.episode}`, start: goToNext } : undefined} />
            {next && <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={goToNext}>
              <SkipForward className="h-4 w-4" aria-hidden="true" />Next episode · S{next.season} E{next.episode}</Button>}
          </div>}
          {tab === "watch" && !activePlayer && pendingScope && <p role="status" className="mb-4 text-sm text-muted-foreground">Finding a working stream for the next episode…</p>}
          {extra.length > 0 && <ul className="mb-3 space-y-3">{extra.map((file) => <WatchSourceCard key={file.url}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm font-medium tabular-nums">
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400">Direct file</span>
                <span className="min-w-0 break-words">{fileDetails(file)}</span>
              </p>
              <div className="flex shrink-0">{tab === "watch" ? playButton(directoryOptions.get(file.url)!) :
                <a className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[0_6px_18px_hsl(0_0%_0%/0.2)] transition-colors duration-200 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background" href={file.url}
                  target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" download><Download className="h-4 w-4" aria-hidden="true" />Download</a>}</div>
            </div>
          </WatchSourceCard>)}</ul>}
          {rows.length ? <>
            <LinkList links={rows} groupBy={groupBy} className="space-y-3" renderLink={(link, grouped) => {
              const watchUrl = evidence.get(link.id)?.watchUrl || link.url;
              if (tab === "watch") {
                const inApp = savedOptions.get(link.id);
                return <WatchSourceCard key={link.id} link={link} skip={chipSkip(link, grouped)} badge={inApp ? "Plays here" : "Verified"}
                  actions={inApp ? <>{playButton(inApp)}{!browserFiles.has(link.id) && <SourceSiteLink href={watchUrl} label="Source player" context={title} link={link} />}</> :
                    <SourceSiteLink href={watchUrl} label="Open player" context={title} link={link} />} />;
              }
              if (isResolvableDownload(link)) return <WatchSourceCard key={link.id}>
                <ResolveDownloadButton key={evidence.get(link.id)!.checkedAt} initialFiles={evidence.get(link.id)!.downloads}
                  onUnavailable={() => working.reject(link)} hideScope={grouped} link={link} identity={identity} />
              </WatchSourceCard>;
              return <WatchSourceCard key={link.id} link={link} skip={chipSkip(link, grouped)} badge="Verified"
                actions={<a href={link.url} target="_blank" rel="noopener noreferrer" download aria-label={`Download · ${link.quality || "Standard"}`}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[0_6px_18px_hsl(0_0%_0%/0.2)] transition-colors duration-200 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
                  <Download className="h-4 w-4" aria-hidden="true" />Download</a>} />;
            }} />
            {working.isChecking && <ul className="mt-3"><CheckingMoreCard checked={working.checkedCount} total={working.totalCount} /></ul>}
          </> : extra.length === 0 && busy ? <ul aria-hidden="true" className="space-y-3"><li className="space-y-3 rounded-xl border border-border/40 bg-card/30 p-4">
            <div className="h-5 w-24 animate-pulse rounded bg-foreground/10 motion-reduce:animate-none" />
            <div className="flex gap-1.5">{[14, 10, 16].map((width) => <div key={width} className="h-4 animate-pulse rounded bg-foreground/[0.07] motion-reduce:animate-none" style={{ width: `${width * 4}px` }} />)}</div>
            <div className="h-11 w-full animate-pulse rounded-lg bg-foreground/[0.07] motion-reduce:animate-none" />
          </li><CheckingMoreCard checked={working.isChecking ? working.checkedCount : undefined} total={working.isChecking ? working.totalCount : undefined} /></ul> : extra.length === 0 && <div className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border/70 px-4 text-center">
            <Icon className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{(search.isFetching || directory.isFetching) ? "Gathering your options…" : tab === "watch" ? "No verified in-app streams found." : "No downloads just yet. Try again soon."}</p>
          </div>}

          <AlternateWatchPlayers title={title} releaseYear={releaseYear} action={tab} id={contentId} type={contentType} season={selectedSeason} episode={selectedEpisode} />
        </TabsContent>;
      })}
    </Tabs>
  </div>;
}
