import type { SourceMediaType } from "@/shared/types/watchSources";
import { WATCH_EMBED_BASE } from "@/shared/constants/watchEmbeds";

interface Props {
  id: number;
  title: string;
  releaseYear?: string;
  type: SourceMediaType;
  season: string;
  episode: string;
}

/** These provider players can open ad tabs during playback. */
export function watchPlayerOpensAds(url: string) {
  return url.startsWith("https://vaplayer.ru/embed/") || url.startsWith("https://vidsrc2.ru/embed/");
}

export function alternateWatchUrls({ id, type, season, episode, title }: Pick<Props, "id" | "type" | "season" | "episode" | "title">) {
  if (type === "tv" && (season === "all" || episode === "all")) return [];
  const path = type === "movie" ? `movie/${id}` : `tv/${id}/${season}/${episode}`;
  const episodeQuery = type === "tv" ? `&season=${season}&episode=${episode}` : "";
  const slug = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return [
    `https://vidrock.net/${path}`,
    `https://vidlink.pro/${path}`,
    `${WATCH_EMBED_BASE}${type}/${id}${type === "tv" ? `?s=${season}&e=${episode}&autonext=false` : ""}`,
    `https://vidsrc.sh/embed/${path}`,
    `https://player.vidzee.wtf/embed/${path}`,
    `https://vaplayer.ru/embed/${path}`,
    `https://vidnest.fun/${path}`,
    `https://vidspark.to/${path}`,
    `https://embed.thugtv.st/${path}`,
    `https://vidqueen.st/embed/${path}`,
    type === "movie" ? `https://www.2embed.cc/embed/${id}` : `https://www.2embed.cc/embedtv/${id}&s=${season}&e=${episode}`,
    `https://vidsrc2.ru/embed/${path}`,
    `https://rivestream.pro/embed?type=${type}&id=${id}${episodeQuery}`,
    ...(slug ? [type === "movie" ? `https://cno.to/watch/${id}-${slug}` : `https://cno.to/watch/show/${id}-${slug}/${season}/${episode}`] : []),
  ];
}

export default function AlternateWatchPlayers({ id, type, season, episode, title, releaseYear }: Props) {
  if (type === "tv" && (season === "all" || episode === "all")) {
    return <p className="mt-4 text-sm text-muted-foreground">Choose a season and episode to see external options.</p>;
  }
  const path = type === "movie" ? `movie/${id}` : `tv/${id}/${season}/${episode}`;
  const episodeQuery = type === "tv" ? `&season=${season}&episode=${episode}` : "";
  const riveQuery = `type=${type}&id=${id}${episodeQuery}`;
  const fileDirectory = !title.trim() || /[/\\]/.test(title) || /^\.{1,2}$/.test(title) ? null :
    type === "tv" ? `https://a.111477.xyz/tvs/${encodeURIComponent(title)}/${season === "0" ? "Specials" : `Season%20${season}`}/` :
    /^\d{4}$/.test(releaseYear || "") ? `https://a.111477.xyz/movies/${encodeURIComponent(`${title} (${releaseYear})`)}/` : null;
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
