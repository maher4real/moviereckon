import type { ReactNode } from "react";
import { CircleCheck } from "lucide-react";
import type { WatchSourceLink } from "@/shared/types/watchSources";
import { cn } from "@/shared/lib/utils";
import WatchMetaChips, { QualityHeading } from "./WatchMetaChips";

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
  return <li className={cn("watch-card-enter min-w-0 rounded-xl border border-border/60 bg-card/50 px-3 py-2.5 transition-colors duration-200 hover:border-border focus-within:border-primary/60 focus-within:bg-card/80", className)}>
    {server !== undefined && <p className="sr-only">Server {server}</p>}
    {children ?? <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
      <div className="contents">
        <div className="flex flex-wrap items-center gap-2">
          {link && <QualityHeading link={link} />}
          {badge && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-400">
            <CircleCheck className="h-3 w-3" aria-hidden="true" />{badge}</span>}
        </div>
        {link && <WatchMetaChips className="col-span-2 row-start-2" link={link} skip={[link.quality, ...skip]} />}
      </div>
      {actions && <div className="col-start-2 row-start-1 flex shrink-0 flex-wrap gap-2 [&>*]:flex-1 sm:flex-col sm:items-stretch sm:[&>*]:flex-none">{actions}</div>}
    </div>}
  </li>;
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
