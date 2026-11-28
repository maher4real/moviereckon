import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { cn } from "@/shared/lib/utils";

export interface ChoiceOption { value: string; label: string; title?: string }

/**
 * A row of visible choices instead of a native dropdown. Arrow keys move focus
 * only; Enter or a click selects. Moving a TV remote or keyboard across the row
 * therefore never starts a search for every option it passes.
 */
export default function ChoiceChips({ label, options, value, onChange, className, compact = false }: {
  label: string;
  options: ChoiceOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /** Square number chips, e.g. episodes. */
  compact?: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const labelId = useId();
  // Keep the chosen chip in view when the row scrolls sideways.
  useEffect(() => {
    const selected = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    selected?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [value]);
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const buttons = [...(row.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = buttons.indexOf(event.currentTarget);
    const target = event.key === "ArrowRight" ? buttons[index + 1] : event.key === "ArrowLeft" ? buttons[index - 1] :
      event.key === "Home" ? buttons[0] : event.key === "End" ? buttons.at(-1) : undefined;
    if (!target) return;
    event.preventDefault();
    target.focus();
  };
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  return <div className={cn("min-w-0", className)}>
    <p id={labelId} className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
    <div ref={row} role="group" aria-labelledby={labelId}
      className="-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
      {options.map((option, index) => {
        const selected = option.value === value;
        return <button key={option.value} type="button" aria-pressed={selected} title={option.title}
          tabIndex={index === selectedIndex ? 0 : -1} onKeyDown={move} onClick={() => { if (!selected) onChange(option.value); }}
          className={cn("min-h-11 shrink-0 snap-start rounded-lg text-sm font-semibold tabular-nums transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            compact ? "min-w-11 px-3" : "px-4",
            selected ? "bg-primary text-primary-foreground shadow-[0_6px_18px_hsl(0_0%_0%/0.2)]" :
              "bg-foreground/[0.06] text-foreground/80 ring-1 ring-inset ring-border/60 hover:bg-primary/15 hover:text-foreground")}>
          {option.label}
        </button>;
      })}
    </div>
  </div>;
}
