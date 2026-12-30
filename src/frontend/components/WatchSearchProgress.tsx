import { Check } from "lucide-react";
import { cn } from "@/shared/lib/utils";

export type WatchSearchPhase = "search" | "check" | "files";

interface Props {
  phase: WatchSearchPhase;
  label: string;
  /** Completed units; omitted for an indeterminate bar. */
  value?: number;
  max?: number;
  found: number;
}

const steps: Array<{ phase: WatchSearchPhase; label: string }> = [
  { phase: "search", label: "Search" },
  { phase: "check", label: "Verify" },
];

/** Linear progress for the link search: a stepper plus one bar, no spinners. */
export default function WatchSearchProgress({ phase, label, value, max, found }: Props) {
  const determinate = value !== undefined && !!max;
  const percent = determinate ? Math.min(100, Math.max(4, (value / max) * 100)) : 0;
  const activeStep = phase === "search" ? 0 : 1;
  const ariaLabel = phase === "search" ? "Searching catalogs" : "Checking links";
  return <div className="min-w-0 flex-1 space-y-2.5">
    <div className="flex flex-wrap items-center gap-1.5 text-[10px] sm:gap-3 sm:text-[11px] font-semibold uppercase tracking-wider">
      {steps.map((step, index) => <span key={step.phase} className={cn("flex items-center gap-1.5",
        index < activeStep ? "text-foreground/70" : index === activeStep ? "text-primary" : "text-muted-foreground/60")}>
        <span className={cn("flex h-4 w-4 items-center justify-center rounded-full text-[10px] tabular-nums",
          index < activeStep ? "bg-foreground/15" : index === activeStep ? "bg-primary text-primary-foreground" : "bg-foreground/10")}>
          {index < activeStep ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : index + 1}
        </span>{step.label}
      </span>)}
      {found > 0 && <span className="ml-auto rounded-full bg-emerald-500/15 px-2 py-0.5 normal-case tracking-normal text-emerald-400 tabular-nums">
        {found} ready
      </span>}
    </div>
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <p role="status" aria-live="polite" className="truncate text-foreground/90">{label}</p>
      {determinate && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{value}/{max}</span>}
    </div>
    <div role="progressbar" aria-label={ariaLabel} aria-valuemin={0} aria-valuemax={determinate ? max : undefined}
      aria-valuenow={determinate ? value : undefined} className="relative h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
      {determinate ? <div className="watch-search-glow h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${percent}%` }} /> :
        <div className="watch-search-sweep absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-to-r from-primary/0 via-primary to-primary/0" />}
    </div>
  </div>;
}
