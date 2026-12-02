import { AudioLines } from "lucide-react";
import type { WatchSourceLink } from "@/shared/types/watchSources";
import { cn } from "@/shared/lib/utils";

export function watchLinkScope(link: WatchSourceLink): string | null {
  if (link.scope === "episode") return `S${link.season} · E${link.episode}`;
  if (link.scope === "season") return `Season ${link.season} pack`;
  if (link.scope === "episode-range") return `S${link.season} · E${link.episode}–${link.episodeEnd}`;
  return null;
}

/** Friendly tier for a resolution ("Full HD", "4K"), or null when unknown. */
export function qualityTier(link: Pick<WatchSourceLink, "resolution" | "quality">): string | null {
  const resolution = link.resolution ?? Number(link.quality?.match(/(\d{3,4})p/i)?.[1] ?? 0);
  if (resolution >= 2160) return "4K UHD";
  if (resolution >= 1440) return "QHD";
  if (resolution >= 1080) return "Full HD";
  if (resolution >= 720) return "HD";
  if (resolution > 0) return "SD";
  return null;
}

/** Quality heading for a source card: resolution in large type with its tier. */
export function QualityHeading({ link, className }: { link: WatchSourceLink; className?: string }) {
  const tier = qualityTier(link);
  const quality = link.quality || "Standard";
  return <p className={cn("flex items-baseline gap-2", className)}>
    <span className="text-lg font-bold leading-none tracking-tight">{quality}</span>
    {tier && tier !== quality && <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider",
      tier === "4K UHD" ? "bg-amber-400/15 text-amber-300" : tier === "Full HD" || tier === "QHD" ? "bg-sky-400/15 text-sky-300" : "bg-foreground/10 text-muted-foreground")}>{tier}</span>}
  </p>;
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

export function WatchSpecChips({ specs }: { specs: string[] }) {
  if (!specs.length) return null;
  return <ul className="flex flex-wrap gap-1.5">
    {specs.map((chip) => <li key={chip} className="rounded-md bg-foreground/[0.06] px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground/75 ring-1 ring-inset ring-border/60">{chip}</li>)}
  </ul>;
}

/** Facts about a source: technical specs as chips, audio languages as one readable line. */
export default function WatchMetaChips({ link, skip = [], className }: { link: WatchSourceLink; skip?: Array<string | null | undefined>; className?: string }) {
  const specs = [...new Set([watchLinkScope(link), link.codec, link.bitDepth ? `${link.bitDepth}-bit` : null, ...(link.formats || []), link.size]
    .filter((value): value is string => !!value && !skip.includes(value)))];
  const languages = [...new Set((link.languages || []).filter((value) => !!value && !skip.includes(value)).map(capitalize))];
  if (!specs.length && !languages.length) return null;
  return <div className={cn("min-w-0 space-y-1.5", className)}>
    <WatchSpecChips specs={specs} />
    {languages.length > 0 && <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <AudioLines className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">Audio:</span>
      <span className="truncate" title={languages.join(", ")}>{languages.join(" · ")}</span>
      {languages.length > 1 && <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 text-[10px] font-semibold uppercase tracking-wider">{languages.length > 2 ? "Multi" : "Dual"} audio</span>}
    </p>}
  </div>;
}
