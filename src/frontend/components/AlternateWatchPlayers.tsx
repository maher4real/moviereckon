import { ExternalLink } from "lucide-react";
import type { SourceMediaType } from "@/shared/types/watchSources";

interface Props {
  id: number;
  title: string;
  releaseYear?: string;
  type: SourceMediaType;
  action: "watch" | "download";
  season: string;
  episode: string;
}

export default function AlternateWatchPlayers({ id, type, season, episode, action, title, releaseYear }: Props) {
  if (type === "tv" && (season === "all" || episode === "all")) {
    return <p className="mt-4 text-sm text-muted-foreground">Choose a season and episode to see external options.</p>;
  }
  const path = type === "movie" ? `movie/${id}` : `tv/${id}/${season}/${episode}`;
  const episodeQuery = type === "tv" ? `&season=${season}&episode=${episode}` : "";
  const riveQuery = `type=${type}&id=${id}${episodeQuery}`;
  const slug = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const fileDirectory = !title.trim() || /[/\\]/.test(title) || /^\.{1,2}$/.test(title) ? null :
    type === "tv" ? `https://a.111477.xyz/tvs/${encodeURIComponent(title)}/${season === "0" ? "Specials" : `Season%20${season}`}/` :
    /^\d{4}$/.test(releaseYear || "") ? `https://a.111477.xyz/movies/${encodeURIComponent(`${title} (${releaseYear})`)}/` : null;
  if (action === "download") {
    return <details className="mt-4 rounded-xl border border-border px-4 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Check external download options</summary>
      <p className="text-muted-foreground">These sites check file availability when opened.</p>
      <a className="inline-flex min-h-11 items-center underline" href={`https://rivestream.pro/download?${riveQuery}`}
        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Server 1 · Open download page in new tab">Server 1</a>
      <a className="ml-4 inline-flex min-h-11 items-center underline" href={`https://vidvault.to/${path}`} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Server 2 · Check file conversion options">Server 2</a>
      {fileDirectory && <a className="ml-4 inline-flex min-h-11 items-center underline" href={fileDirectory} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        <span aria-hidden="true">Server 3</span><span className="sr-only">Server 3 · {type === "tv" ? `Browse season ${season} files` : "Browse movie files"}</span>
      </a>}
    </details>;
  }
  const urls = [
    `https://vidrock.net/${path}`,
    `https://vidlink.pro/${path}`,
    `https://cinesrc.st/embed/${type}/${id}${type === "tv" ? `?s=${season}&e=${episode}` : ""}`,
    `https://vidsrc.sh/embed/${path}`,
    `https://player.vidzee.wtf/embed/${path}`,
    `https://vaplayer.ru/embed/${path}`,
    `https://vidnest.fun/${path}`,
    `https://vidspark.to/${path}`,
    `https://embed.thugtv.st/${path}`,
    `https://vidqueen.st/embed/${path}`,
    type === "movie" ? `https://www.2embed.cc/embed/${id}` : `https://www.2embed.cc/embedtv/${id}&s=${season}&e=${episode}`,
    `https://vidsrc2.ru/embed/${path}`,
    `https://rivestream.pro/embed?${riveQuery}`,
    ...(slug ? [type === "movie" ? `https://cno.to/watch/${id}-${slug}` : `https://cno.to/watch/show/${id}-${slug}/${season}/${episode}`] : []),
  ];
  const query = encodeURIComponent(title);
  const catalogs = [
    `https://officialmoviebox.com/web/searchResult?keyword=${query}`,
    `https://lookmovie4.to/${type === "movie" ? "movies" : "shows"}/search?q=${query}`,
    `https://www3.fsonline.tv/search?keyword=${query}`,
    `https://streamos.top/search?q=${query}`,
    ...(releaseYear ? [`/api/watch-sources/catalog?title=${query}&year=${encodeURIComponent(releaseYear)}&type=${type}`] : []),
  ];
  const chip = "inline-flex min-h-11 items-center gap-2 rounded-lg bg-foreground/[0.06] px-3 text-sm font-medium text-foreground/85 ring-1 ring-inset ring-border/60 transition-colors duration-200 hover:bg-primary/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
  return <><details className="group mt-4 rounded-xl border border-border/60 bg-card/30 px-4 text-sm">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <span>Other players<span className="ml-2 text-xs font-normal text-muted-foreground">open on the source site</span></span>
      <span aria-hidden="true" className="text-muted-foreground transition-transform duration-200 group-open:rotate-90">›</span>
    </summary>
    <p className="text-muted-foreground">These sites check playback themselves and open in a new tab. They don’t give MovieReckon a direct stream.</p>
    <ul aria-label="External players" className="flex flex-wrap gap-2 py-3">{urls.map((url, index) => <li key={url}>
      <a className={chip} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
        aria-label={`Open Server ${index + 1} in a new tab`}>
        Server {index + 1}<ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
      </a></li>)}</ul>
  </details>
    <details className="group mt-3 rounded-xl border border-border/60 bg-card/30 px-4 text-sm">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        Search external catalogs for this title
        <span aria-hidden="true" className="text-muted-foreground transition-transform duration-200 group-open:rotate-90">›</span>
      </summary>
      <div className="flex flex-wrap gap-2 pb-3">{catalogs.map((url, i) => <a key={url} className={chip} href={url}
        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Server {i + 1}<ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /></a>)}</div>
    </details></>;
}
