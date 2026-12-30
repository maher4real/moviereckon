import { CircleX, Clock3, Medal, Rocket, Star, Timer } from "lucide-react";
import type * as mongoClient from "@/frontend/api";
import { cn } from "@/shared/utils/cn";

const RATING_WORDS: Record<number, string> = {
  1: "Awful", 2: "Awful", 3: "Poor", 4: "Poor", 5: "Okay", 6: "Decent", 7: "Good", 8: "Great", 9: "Excellent", 10: "Masterpiece",
};

export function ratingTone(rating: number): string {
  if (rating >= 8) return "text-emerald-400 bg-emerald-400/10 border-emerald-400/30";
  if (rating >= 6) return "text-sky-400 bg-sky-400/10 border-sky-400/30";
  if (rating >= 4) return "text-amber-400 bg-amber-400/10 border-amber-400/30";
  return "text-rose-400 bg-rose-400/10 border-rose-400/30";
}

export function RatingPill({ rating }: { rating: number }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums", ratingTone(rating))}>
      <Star className="size-3 fill-current" aria-hidden="true" />
      {Number.isInteger(rating) ? rating : rating.toFixed(1)}<span className="sr-only"> out of 10</span>
    </span>
  );
}

/** Ten numbered steps; reads faster than stars and works on touch. */
export function RatingPicker({ value, onChange, idPrefix }: { value: number; onChange: (value: number) => void; idPrefix: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p id={`${idPrefix}-label`} className="text-xs text-muted-foreground">Your rating</p>
        <p className="text-sm font-semibold tabular-nums" aria-live="polite">
          {value}/10 <span className={cn("font-medium", ratingTone(value).split(" ")[0])}>{RATING_WORDS[value]}</span>
        </p>
      </div>
      <div className="mt-2 grid grid-cols-10 gap-1" role="radiogroup" aria-labelledby={`${idPrefix}-label`}>
        {Array.from({ length: 10 }, (_, index) => {
          const rating = index + 1;
          const active = rating <= value;
          return (
            <button
              key={rating}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={`Rate ${rating} out of 10`}
              onClick={() => onChange(rating)}
              className={cn(
                "h-9 rounded-md border text-xs font-semibold tabular-nums transition-colors sm:h-10",
                active ? ratingTone(value) : "border-border/60 text-muted-foreground hover:border-border hover:text-foreground",
              )}
            >
              {rating}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type FeedbackOption = {
  value: mongoClient.FeedbackType;
  label: string;
  icon: typeof Rocket;
  color: string;
};

export const FEEDBACK_OPTIONS: FeedbackOption[] = [
  { value: "give_it_a_go", label: "Give it a go", icon: Rocket, color: "text-blue-400 bg-blue-400/10 border-blue-400/30" },
  { value: "one_time_watch", label: "One-time watch", icon: Timer, color: "text-primary bg-primary/10 border-primary/30" },
  { value: "must_watch", label: "Must Watch", icon: Medal, color: "text-emerald-400 bg-emerald-400/10 border-emerald-400/30" },
  { value: "skip", label: "Skip", icon: CircleX, color: "text-rose-400 bg-rose-400/10 border-rose-400/30" },
  { value: "not_now", label: "Not now", icon: Clock3, color: "text-amber-400 bg-amber-400/10 border-amber-400/30" },
];

export function FeedbackTag({ feedbackType }: { feedbackType: mongoClient.FeedbackType }) {
  const option = FEEDBACK_OPTIONS.find((o) => o.value === feedbackType);
  if (!option) return null;
  const Icon = option.icon;

  return (
    <span className={cn("inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border", option.color)}>
      <Icon className="w-2.5 h-2.5" />
      {option.label}
    </span>
  );
}
