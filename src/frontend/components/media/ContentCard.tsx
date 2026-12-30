import { memo, useState, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { Eye, Sparkles, Bookmark, Play, Star } from "lucide-react";
import { Movie, TVShow, getPosterUrl, getBackdropUrl, getLanguageLabel } from "@/shared/lib/tmdb";
import { useUserData } from "@/frontend/hooks/useUserData";
import { useWatchlist } from "@/frontend/features/watchlist/useWatchlist";
import { useIsMobile } from "@/frontend/hooks/use-mobile";
import { cn } from "@/shared/utils/cn";
import MediaImage from "@/frontend/components/media/MediaImage";
import ContentReactionButtons from "@/frontend/features/detail/ContentReactionButtons";
import { Popover, PopoverContent, PopoverTrigger } from "@/frontend/components/ui/popover";
import { RecommendationReason } from "@/shared/lib/recommendation";

export interface WatchlistFlyEventDetail {
  x: number;
  y: number;
  width: number;
  height: number;
  posterUrl: string;
}

interface ContentCardProps {
  item: Movie | TVShow;
  type: "movie" | "tv" | "mixed";
  showActions?: boolean;
  variant?: "poster" | "landscape";
  recommendationReasons?: RecommendationReason[];
  recommendationSeedTitle?: string | null;
}

function ContentCardComponent({
  item,
  type,
  showActions = true,
  variant = "poster",
  recommendationReasons = [],
  recommendationSeedTitle = null,
}: ContentCardProps) {
  const location = useLocation();
  const { isWatched, addToWatchHistory } = useUserData();
  const { isInWatchlist, toggleItem: toggleWatchlist, setStatus: setWatchlistStatus } = useWatchlist();
  const isMobile = useIsMobile();
  const reduceMotion = useReducedMotion();
  const posterRef = useRef<HTMLDivElement>(null);
  const [watchAnimating, setWatchAnimating] = useState(false);
  const [bookmarkAnimating, setBookmarkAnimating] = useState(false);

  const isTV = "first_air_date" in item;
  const itemType = type === "mixed" ? (isTV ? "tv" : "movie") : type;
  const contentType = itemType as "movie" | "tv";

  const title = "title" in item ? item.title : item.name;
  const year = ("release_date" in item ? item.release_date : item.first_air_date)?.split("-")[0] || "";

  const watched = isWatched(item.id, contentType);
  const bookmarked = isInWatchlist(item.id, contentType);

  const fromPath = `${location.pathname}${location.search}${location.hash}`;

  const handleWatched = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!watched) {
      setWatchAnimating(true);
      setTimeout(() => setWatchAnimating(false), 300);
      await addToWatchHistory({
        content_id: item.id,
        content_type: contentType,
        title,
        poster_path: item.poster_path,
        genres: item.genre_ids || [],
        language: item.original_language || "en",
      });
      if (bookmarked && typeof setWatchlistStatus === "function") {
        await setWatchlistStatus(item.id, contentType, "completed").catch(() => undefined);
      }
    }
  };

  const handleBookmark = async (e: React.MouseEvent) => {
    e.stopPropagation();
    
    if (!bookmarked && posterRef.current && !reduceMotion) {
      // Trigger fly animation before actual state update
      const rect = posterRef.current.getBoundingClientRect();
      const eventDetail: WatchlistFlyEventDetail = {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        posterUrl: getPosterUrl(item.poster_path, "medium"),
      };
      window.dispatchEvent(new CustomEvent("watchlist-fly-anim", { detail: eventDetail }));
    }

    setBookmarkAnimating(true);
    setTimeout(() => setBookmarkAnimating(false), 300);
    await toggleWatchlist({
      content_id: item.id,
      content_type: contentType,
      title,
      poster_path: item.poster_path,
    });
  };

  const getLangBadgeClass = (lang: string) => {
    switch (lang) {
      case "hi":
        return "badge-hindi";
      case "en":
        return "badge-english";
      case "ta":
        return "badge-tamil";
      case "te":
        return "badge-telugu";
      case "gu":
        return "badge-gujarati";
      default:
        return "bg-muted";
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    if (isMobile) {
      e.preventDefault();
      return;
    }

    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData(
      "application/x-watchlist-item",
      JSON.stringify({
        content_id: item.id,
        content_type: contentType,
        title,
        poster_path: item.poster_path,
      }),
    );
  };

  return (
    <div
      draggable={!isMobile}
      onDragStart={handleDragStart}
      className="relative min-w-0 w-full group/card"
    >
      <motion.div
        whileHover={reduceMotion ? undefined : { y: -4 }}
        whileTap={reduceMotion ? undefined : { scale: 0.985 }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        className="content-card-frame relative min-w-0 w-full"
      >
      <Link to={`/${itemType}/${item.id}`} state={{ from: fromPath }} aria-label={`View ${title}`} draggable={false} className="absolute inset-0 z-10 rounded-lg" />
      {/* Poster */}
      <div ref={posterRef} className={cn("relative overflow-hidden rounded-lg poster-card", variant === "landscape" ? "aspect-video" : "aspect-[2/3]")}>
        <MediaImage
          src={variant === "landscape" && item.backdrop_path ? getBackdropUrl(item.backdrop_path, "medium") : getPosterUrl(item.poster_path, "medium")}
          alt={title}
          className="w-full h-full object-cover"
          loading="lazy"
          fallbackSrc="/fallbacks/poster.svg"
        />

        {/* Hover Overlay */}
        <div className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_50%_45%,hsl(var(--primary)/0.28),transparent_38%),linear-gradient(180deg,transparent,hsl(var(--background)/0.78))] opacity-0 transition-opacity group-hover/card:opacity-100">
          <motion.div
            className="poster-play-button"
            initial={false}
            whileHover={{ scale: 1.08 }}
            transition={{ type: "spring", stiffness: 420, damping: 24 }}
          >
            <Play className="h-5 w-5 fill-current" />
          </motion.div>
        </div>

        {/* Action Buttons - Red themed for consistency */}
        {showActions && (
          <div className="poster-quick-actions absolute bottom-2 left-2 right-2 z-20">
            <motion.button
              onClick={handleWatched}
              whileTap={{ scale: 0.94 }}
              transition={{ type: "spring", stiffness: 500, damping: 28 }}
              className={cn(
                "flex min-h-11 min-w-11 items-center justify-center rounded-md action-btn transition-colors",
                watched
                  ? "brand-primary-button text-primary-foreground"
                  : "bg-background/80 text-foreground hover:bg-primary/20 hover:text-primary",
                watchAnimating && "animate-watched-pop"
              )}
              title={watched ? "Watched" : "Mark as watched"}
              aria-label={`${watched ? "Watched" : "Mark as watched"}: ${title}`}
              aria-pressed={watched}
            >
              <Eye className={cn("size-4", watchAnimating && "animate-pulse")} />
            </motion.button>
            <ContentReactionButtons
              contentId={item.id}
              contentType={contentType}
              title={title}
              posterPath={item.poster_path}
              genres={item.genre_ids || []}
              language={item.original_language || "en"}
              size="compact"
            />
            <motion.button
              onClick={handleBookmark}
              whileTap={{ scale: 0.92 }}
              transition={{ type: "spring", stiffness: 520, damping: 28 }}
              className={cn(
                "flex min-h-11 min-w-11 items-center justify-center rounded-md action-btn transition-colors",
                bookmarked
                  ? "brand-primary-button text-primary-foreground"
                  : "bg-background/80 text-foreground hover:bg-primary/20 hover:text-primary",
                bookmarkAnimating && "animate-heart-pop"
              )}
              title={bookmarked ? "Remove from Watchlist" : "Add to Watchlist"}
              aria-label={`${bookmarked ? "Remove from watchlist" : "Add to watchlist"}: ${title}`}
              aria-pressed={bookmarked}
            >
              <Bookmark className={cn("size-4", bookmarked && "fill-current", bookmarkAnimating && "animate-pulse")} />
            </motion.button>
          </div>
        )}

        {/* Rating Badge */}
        {item.vote_average > 0 && (
          <div className="rating-badge absolute top-2 right-2">
            <Star className="h-3 w-3 fill-current" />
            {item.vote_average.toFixed(1)}
          </div>
        )}

        {/* Language Badge */}
        <div
          className={cn(
            "language-badge absolute top-2 left-2",
            getLangBadgeClass(item.original_language)
          )}
        >
          {getLanguageLabel(item.original_language).slice(0, 2).toUpperCase()}
        </div>

        {/* Watched Indicator */}
        {watched && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            className="absolute inset-0 bg-background/40 flex items-center justify-center pointer-events-none"
          >
            <motion.div
              initial={{ scale: 0.7 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 500, damping: 24 }}
              className="brand-primary-button rounded-full p-2"
            >
              <Eye className="w-6 h-6 text-primary-foreground" />
            </motion.div>
          </motion.div>
        )}
      </div>

      {/* Info */}
      <h3 className="mt-3 break-words text-sm font-semibold leading-snug line-clamp-2 group-hover/card:text-foreground/80 transition-colors">
        {title}
      </h3>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{year}</p>
        {recommendationReasons.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative z-20 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                onClick={(event) => event.stopPropagation()}
              >
                <Sparkles className="h-3 w-3" />
                Why This
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              sideOffset={8}
              className="w-72 overflow-hidden border border-primary/30 p-0"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="border-b border-border/60 bg-muted/40 px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-primary">
                  Why This Pick
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {recommendationSeedTitle
                    ? `Because you liked ${recommendationSeedTitle}`
                    : "Because this matches your taste profile"}
                </p>
              </div>
              <div className="space-y-2 px-3 py-3">
                {recommendationReasons.slice(0, 3).map((reason, index) => (
                  <div
                    key={`${reason.label}-${index}`}
                    className="rounded-lg border border-border/60 bg-background/80 px-2.5 py-2"
                  >
                    <p className="text-xs font-medium text-foreground">{reason.label}</p>
                    {reason.evidence ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {reason.evidence}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>
      </motion.div>
    </div>
  );
}

export const ContentCard = memo(ContentCardComponent);
export default ContentCard;
