import { useState } from "react";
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
  const [choice, setChoice] = useState(0);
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
        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open download page in new tab</a>
      <a className="ml-4 inline-flex min-h-11 items-center underline" href={`https://vidvault.to/${path}`} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Check file conversion options</a>
      {fileDirectory && <a className="ml-4 inline-flex min-h-11 items-center underline" href={fileDirectory} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {type === "tv" ? `Browse season ${season} files` : "Browse movie files"}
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
  return <><section aria-label="External playback" className="mt-4 rounded-xl border border-border px-4 py-3 text-sm">
    <h4 className="font-medium">External player</h4>
    <p className="text-muted-foreground">Playback availability is checked by the player when you open it.</p>
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <select aria-label="External player" className="min-h-11 rounded-lg border border-border bg-card px-3" value={choice} onChange={(event) => setChoice(Number(event.target.value))}>
        {urls.map((url, index) => <option key={url} value={index}>{new URL(url).hostname.replace(/^www\./, "")}</option>)}
      </select>
      <a className="inline-flex min-h-11 items-center underline" href={urls[choice]} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open player in new tab</a>
    </div>
  </section>
    <details className="mt-3 rounded-xl border border-border px-4 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Search external catalogs for this title</summary>
      <div className="flex flex-wrap gap-4">{catalogs.map((url, i) => <a key={url} className="inline-flex min-h-11 items-center underline" href={url}
        target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Search catalog {i + 1}</a>)}</div>
    </details></>;
}
