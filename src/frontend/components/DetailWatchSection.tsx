import { useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Play, RefreshCw } from "lucide-react";
import { contentSourceLinks, directMediaFormat, episodeSourceLinks, isDirectFileLink, isResolvableDownload, isResolvablePlayer } from "@/shared/lib/watchSources";
import { useWatchSources, watchSourcesQueryKey } from "@/frontend/hooks/useWatchSources";
import { fetchWithAuth } from "@/frontend/lib/api/http";
import { searchWatchLinks } from "@/frontend/lib/mongodbClient";
import type { DetailWatchProps } from "./DeferredWatchSources";
import { cn } from "@/shared/lib/utils";
import type { DirectMediaSource, ResolvedDownload, WatchSourceLink } from "@/shared/types/watchSources";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import AlternateWatchPlayers from "./AlternateWatchPlayers";
import InlineWatchOption, { type InlinePlayback } from "./InlineWatchOption";
import WatchLinkButton from "./WatchLinkButton";
import { useWorkingWatchLinks } from "@/frontend/hooks/useWorkingWatchLinks";
import ResolveDownloadButton, { fileDetails } from "./ResolveDownloadButton";
import LoadingIndicator from "./LoadingIndicator";
import WatchMetaChips, { watchLinkScope } from "./WatchMetaChips";

function playableFiles(files: ResolvedDownload[]): DirectMediaSource[] {
  return files.flatMap((file) => {
    const format = file.contentType === "video/mp4" ? "mp4" : file.contentType === "video/webm" ? "webm" : null;
    return format ? [{ url: file.url, label: fileDetails(file), format }] : [];
  });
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
  const [activePlayer, setActivePlayer] = useState<(InlinePlayback & { key: string }) | null>(null);
  const playButton = (selection: InlinePlayback & { key: string }) =>
    <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => setActivePlayer(selection)}
      aria-pressed={activePlayer?.key === selection.key}><Play className="h-4 w-4" aria-hidden="true" />Play here</Button>;
  const [progress, setProgress] = useState("Finding your next play…");
  const [stopped, setStopped] = useState(false);
  const [catalogProgress, setCatalogProgress] = useState<{ completed: number; total: number }>();
  const [selectedSeason, setSeason] = useState(season === undefined ? "all" : String(season));
  const [selectedEpisode, setEpisode] = useState(episode === undefined ? "all" : String(episode));
  const identity = { contentId, contentType };
  const search = useQuery({
    queryKey: ["watch-source-search", contentType, contentId],
    queryFn: ({ signal }) => searchWatchLinks({ contentId, contentType }, (event) => {
      if (signal.aborted) return;
      if (event.type === "progress") {
        setProgress(event.message);
        if (event.total && event.completed !== undefined) setCatalogProgress({ total: event.total, completed: event.completed });
      }
      const content = event.type === "content" ? event.content : event.type === "complete" ? event.result.content : null;
      if (content) {
        // A slower saved read must never overwrite freshly imported rows.
        void client.cancelQueries({ queryKey: watchSourcesQueryKey(contentId, contentType) });
        client.setQueryData(watchSourcesQueryKey(contentId, contentType), content);
      }
    }, signal),
    enabled: !stopped, staleTime: 120_000, retry: false, refetchOnWindowFocus: false,
  });
  const links = useMemo(() => contentSourceLinks(saved.data), [saved.data]);
  const seasons = [...new Set([...seasonGuide.map((item) => item.season_number), ...links.flatMap((link) => link.season === null ? [] : [link.season])])].sort((a, b) => a - b);
  if (season !== undefined && !seasons.includes(season)) seasons.push(season);
  const episodeCount = seasonGuide.find((item) => String(item.season_number) === selectedSeason)?.episode_count ?? 0;
  const episodes = [...new Set([...Array.from({ length: episodeCount }, (_, i) => i + 1), ...links.filter((link) => String(link.season) === selectedSeason)
    .flatMap((link) => link.scope === "episode" && link.episode !== null ? [link.episode] : [])])].sort((a, b) => a - b);
  if (episode !== undefined && String(season) === selectedSeason && !episodes.includes(episode)) episodes.push(episode);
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
  const working = useWorkingWatchLinks(filtered, identity, stopped);
  const confirmed = working.confirmed.map(({ link }) => link);
  const evidence = new Map(working.confirmed.map(({ link, check }) => [link.id, check]));
  const browserFiles = new Map(working.confirmed.flatMap(({ link, check }) => {
    const files = playableFiles(check.downloads);
    return files.length ? [[link.id, files] as const] : [];
  }));
  const watch = confirmed.filter((link) => (link.scope === "movie" || link.scope === "episode") && !!(browserFiles.has(link.id) || directMediaFormat(link.url) || isResolvablePlayer(link)));
  const downloads = confirmed.filter((link) => isResolvableDownload(link) || isDirectFileLink(link.url));
  const readyCount = confirmed.length + directoryFiles.length;
  // Only problems get a line of copy; a finished search speaks through the results.
  const notice = stopped ? "Search stopped. Available links are shown below." : search.isError ? "Couldn’t finish the search. Give it another go." :
    search.data?.status === "partial" && !readyCount ? "Search coverage was limited. You can search again." :
    search.data?.status === "busy" ? "Fresh links are on the way. Check back shortly." : null;
  const tabs = [
    { value: "download", label: "Download", Icon: Download, rows: downloads },
    { value: "watch", label: "Watch", Icon: Play, rows: watch },
  ] as const;
  const groupBy = contentType === "tv" ? (rows: WatchSourceLink[]) => groupByEpisode(rows, selectedSeason !== "all") : null;
  // Inside an episode group the S/E chip only repeats the heading.
  const chipSkip = (link: WatchSourceLink, grouped: boolean) => grouped ? [watchLinkScope(link)] : [];
  const selectClass = "min-h-11 rounded-lg border border-border bg-card/60 px-3 text-sm text-foreground";
  return <div className="min-h-0 overflow-y-auto px-5 pb-5 sm:px-6">
    <div className="flex items-center justify-between gap-3 py-4">
      <div aria-live="polite" className="flex-1 min-w-0 text-xs text-muted-foreground">
        {working.isChecking ? <LoadingIndicator label={`Making sure the links work… ${working.checkedCount}/${working.totalCount}`} /> : search.isFetching ? <LoadingIndicator label={progress} /> : directory.isFetching ? <LoadingIndicator label="Checking additional files…" /> :
          working.isError && !stopped && !readyCount ? <p className="text-amber-500">Couldn’t check every link. Give it another go.</p> :
          notice ? <p className={stopped ? "text-muted-foreground" : "text-amber-500"}>{notice}</p> :
          <p><span className="font-semibold tabular-nums text-foreground">{readyCount}</span> {readyCount === 1 ? "option ready" : "options ready"}</p>}
        {(working.isChecking || search.isFetching || directory.isFetching) && <progress aria-label={working.isChecking || !search.isFetching ? "Checking links" : "Searching catalogs"} className="mt-2 block h-1.5 w-full accent-primary"
          max={working.isChecking ? working.totalCount || 1 : catalogProgress?.total || 1}
          value={working.isChecking ? working.checkedCount : search.isFetching ? catalogProgress?.completed : undefined} />}
      </div>
      {!stopped && (working.isChecking || search.isFetching || directory.isFetching) && <Button type="button" variant="ghost" onClick={() => {
        setStopped(true);
        void client.cancelQueries({ queryKey: directoryKey, exact: true });
        void client.cancelQueries({ queryKey: ["watch-source-search", contentType, contentId], exact: true });
      }}>Stop search</Button>}
      <Button type="button" variant="outline" size="icon" aria-label="Search again" title="Search again" className="h-11 w-11 shrink-0 rounded-full" disabled={search.isFetching} onClick={() => { setStopped(false); setCatalogProgress(undefined); working.refresh(); void search.refetch(); if (canSearchDirectory) void directory.refetch(); }}>
        <RefreshCw className={cn("h-4 w-4", search.isFetching && "animate-spin")} aria-hidden="true" />
      </Button>
    </div>
    {contentType === "tv" && <div className="mb-4 flex flex-wrap gap-2">
      <select aria-label="Season" value={selectedSeason} onChange={(event) => { setSeason(event.target.value); setEpisode("all"); setActivePlayer(null); }} className={selectClass}>
        <option value="all">All seasons</option>{seasons.map((value) => <option key={value} value={value}>{value === 0 ? "Specials" : `Season ${value}`}</option>)}
      </select>
      {selectedSeason !== "all" && <select aria-label="Episode" value={selectedEpisode} onChange={(event) => { setEpisode(event.target.value); setActivePlayer(null); }} className={selectClass}>
        <option value="all">All episodes & packs</option>{episodes.map((value) => <option key={value} value={value}>Episode {value}</option>)}
      </select>}
    </div>}
    <Tabs defaultValue={episode === undefined ? "download" : "watch"} onValueChange={() => setActivePlayer(null)}>
      <TabsList aria-label="Link type" className="grid h-12 w-full grid-cols-2 rounded-xl">
        {tabs.map(({ value, label, Icon, rows }) => <TabsTrigger key={value} value={value} className="min-h-10 gap-2 rounded-lg">
          <Icon className="h-4 w-4" aria-hidden="true" />{label}
          <span className="rounded-full bg-foreground/10 px-1.5 text-[11px] font-semibold tabular-nums">{rows.length + (value === "watch" ? directoryWatch.length : directoryFiles.length)}</span>
        </TabsTrigger>)}
      </TabsList>
      {tabs.map(({ value: tab, Icon, rows }) => {
        const extra = tab === "watch" ? directoryWatch : directoryFiles;
        return <TabsContent key={tab} value={tab} className="mt-4">
          {tab === "watch" && activePlayer && <div className="mb-4">
            <InlineWatchOption key={activePlayer.key} title={title} files={activePlayer.files} saved={activePlayer.saved} onClose={() => setActivePlayer(null)} />
          </div>}
          {extra.length > 0 && <ul className="mb-3 space-y-3">{extra.map((file) => <li key={file.url} className="rounded-xl border border-border/70 bg-card/50 p-3 sm:p-4">
            <p className="mb-2 text-sm text-muted-foreground">{fileDetails(file)}</p>
            {tab === "watch" ? playButton({ key: file.url, files: playableFiles([file]) }) :
              <a className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium" href={file.url}
                target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" download><Download className="h-4 w-4" aria-hidden="true" />Download</a>}
          </li>)}</ul>}
          {rows.length ? <LinkList links={rows} groupBy={groupBy} className="space-y-3" renderLink={(link, grouped) => <li key={link.id} className="min-w-0 rounded-xl border border-border/70 bg-card/50 p-3 sm:p-4">
            {tab === "watch" ? <>
              {browserFiles.has(link.id) ? playButton({ key: link.id, files: browserFiles.get(link.id)! }) :
                <WatchLinkButton link={link} context={title} watchUrl={evidence.get(link.id)?.watchUrl} />}
              {evidence.get(link.id)?.playable && !browserFiles.has(link.id) && <div className="mt-2">{playButton({ key: link.id, saved: { ...identity, linkId: link.id } })}</div>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <WatchMetaChips link={link} skip={[watchLinkScope(link), link.codec]} />
              </div>
            </> : isResolvableDownload(link) ? <ResolveDownloadButton key={evidence.get(link.id)!.checkedAt}
              initialFiles={evidence.get(link.id)!.downloads} onUnavailable={() => working.reject(link)} hideScope={grouped} className="py-0 first:pt-0 last:pb-0" link={link} identity={identity} /> :
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="text-sm font-semibold">{link.quality || "Standard"}</p>
                  <WatchMetaChips link={link} skip={[link.quality, ...chipSkip(link, grouped)]} />
                </div>
                <a href={link.url} target="_blank" rel="noopener noreferrer" download aria-label={`Download · ${link.quality || "Standard"}`}
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium transition-colors hover:bg-foreground/5">
                  <Download className="h-4 w-4" aria-hidden="true" />Download
                </a>
              </div>}
          </li>} /> : extra.length === 0 && <div className="flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border/70 px-4 text-center">
            <Icon className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{working.isChecking ? "Making sure the links work…" : (search.isFetching || directory.isFetching) ? "Gathering your options…" : tab === "watch" ? "Nothing to watch here just yet. Try again soon." : "No downloads just yet. Try again soon."}</p>
          </div>}

          {(saved.isSuccess || search.isSuccess) && <AlternateWatchPlayers title={title} releaseYear={releaseYear} action={tab} id={contentId} type={contentType} season={selectedSeason} episode={selectedEpisode} />}
        </TabsContent>;
      })}
    </Tabs>
  </div>;
}
