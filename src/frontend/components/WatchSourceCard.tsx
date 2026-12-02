import type { ReactNode } from "react";
import { CircleCheck, ExternalLink } from "lucide-react";
import type { WatchSourceLink } from "@/shared/types/watchSources";
import { cn } from "@/shared/lib/utils";
import WatchMetaChips, { QualityHeading, watchLinkScope } from "./WatchMetaChips";

/**
 * One verified link: quality first, then quiet facts, then its actions. Cards
 * fade in as each link passes its check, so the list grows one by one.
 */
export default function WatchSourceCard({ link, skip = [], badge, actions, children, className, server }: {
  link?: WatchSourceLink;
  /** Chip values already shown elsewhere (e.g. the episode heading). */
  skip?: Array<string | null | undefined>;
  /** Short status, e.g. "Plays here" or "Direct file". */
  badge?: string;
  actions?: ReactNode;
  /** Replaces the default heading block (e.g. a download resolver with its own layout). */
  children?: ReactNode;
  className?: string;
  server?: number;
}) {
  return <li className={cn("watch-card-enter min-w-0 rounded-xl border border-border/60 bg-card/50 p-4 transition-colors duration-200 hover:border-border focus-within:border-primary/60 focus-within:bg-card/80", className)}>
    {server !== undefined && <p className="mb-2 text-xs font-medium text-muted-foreground">Server {server}</p>}
    {children ?? <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {link && <QualityHeading link={link} />}
          {badge && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-400">
            <CircleCheck className="h-3 w-3" aria-hidden="true" />{badge}</span>}
        </div>
        {link && <WatchMetaChips link={link} skip={[link.quality, ...skip]} />}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2 [&>*]:flex-1 sm:flex-col sm:items-stretch sm:[&>*]:flex-none">{actions}</div>}
    </div>}
  </li>;
}

/** A quiet secondary action that opens the link's own site in a new tab. */
export function SourceSiteLink({ href, label, context, link }: { href: string; label: string; context: string; link: WatchSourceLink }) {
  const detail = [watchLinkScope(link), link.quality || "Standard", link.codec].filter(Boolean).join(" · ");
  return <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={`Watch ${context}: ${detail} (opens in a new tab)`}
    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-background/60 px-4 text-sm font-medium text-foreground/90 transition-colors duration-200 hover:bg-primary/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
    {label}<ExternalLink className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
  </a>;
}

/** Placeholder at the end of a list while more links are still being checked. */
export function CheckingMoreCard({ checked, total }: { checked?: number; total?: number }) {
  return <li aria-hidden="true" className="flex min-h-16 items-center gap-3 rounded-xl border border-dashed border-border/60 px-4 text-sm text-muted-foreground">
    <span className="relative flex h-2.5 w-2.5">
      <span className="absolute inset-0 animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
      <span className="relative h-2.5 w-2.5 rounded-full bg-primary" />
    </span>
    Checking more links…
    {total ? <span className="ml-auto text-xs tabular-nums">{checked ?? 0}/{total}</span> : null}
  </li>;
}
