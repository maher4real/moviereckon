import { lazy, Suspense, useState } from "react";
import { Play, X } from "lucide-react";
import type { SourceMediaType } from "@/shared/types/watchSources";
import { useIsMobile } from "@/frontend/hooks/use-mobile";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerTitle, DrawerTrigger } from "@/frontend/components/ui/drawer";
import { Button } from "@/frontend/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/frontend/components/ui/dialog";
import LoadingIndicator from "@/frontend/components/LoadingIndicator";
import { isRemoteBack, isTvBrowser } from "@/frontend/features/player/tvPlayback";
import { cn } from "@/shared/utils/cn";

const DetailWatchSection = lazy(() => import("./DetailWatchSection"));

export interface DetailWatchProps {
  contentId: number;
  contentType: SourceMediaType;
  title: string;
  releaseYear?: string;
  variant?: "content" | "season" | "episode";
  season?: number;
  episode?: number;
  seasonGuide?: ReadonlyArray<{ season_number: number; episode_count: number }>;
}

function DeferredContent(props: DetailWatchProps) {
  const mobile = useIsMobile();
  // Keep the same player mounted if the phone rotates during playback.
  const [presentation, setPresentation] = useState<"sheet" | "dialog" | null>(null);
  const open = presentation !== null;
  const sheet = open ? presentation === "sheet" : mobile && !isTvBrowser();
  const setOpen = (next: boolean) => setPresentation(next ? (sheet ? "sheet" : "dialog") : null);
  const primary = !props.variant || props.variant === "content";
  // Ten-foot layout: wider popup and strong focus rings for a remote.
  const tv = open && isTvBrowser();
  const label = props.variant === "episode" ? `Watch episode ${props.episode}` :
    props.variant === "season" ? `Watch season ${props.season}` : props.contentType === "movie" ? "Watch movie" : "Watch series";
  const Title = sheet ? DrawerTitle : DialogTitle;
  const Description = sheet ? DrawerDescription : DialogDescription;
  const trigger = <Button type="button" variant={primary ? "default" : "outline"} className="min-h-11 gap-2 px-5">
    <Play className="h-4 w-4" aria-hidden="true" />{label}
  </Button>;
  const body = <>
    <div className={cn("shrink-0 border-b border-border px-3 py-3 pr-14 sm:pl-5", sheet && "relative touch-none select-none pt-2")}>
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-primary">Watch & download</p>
      <Title className="line-clamp-2 break-words text-lg leading-tight sm:text-xl">{props.title}</Title>
      <Description className="sr-only">{sheet ? "Swipe down on the header to close. " : ""}Watch now or download for later.</Description>
      {sheet && <DrawerClose aria-label="Close" data-vaul-no-drag className="absolute right-2 top-1 grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
        <X aria-hidden="true" className="size-5" />
      </DrawerClose>}
    </div>
    <Suspense fallback={<LoadingIndicator label="Opening link search…" className="min-h-48 justify-center" />}>
      <DetailWatchSection {...props} />
    </Suspense>
  </>;
  return <div className={primary ? undefined : "px-4 py-3"}>
    {sheet ? <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent className="mt-0 max-h-[92dvh] overflow-hidden rounded-t-3xl border-x-0 border-b-0 pb-[env(safe-area-inset-bottom,0px)] [&>div:first-child]:mt-2.5 [&>div:first-child]:h-1 [&>div:first-child]:w-11 [&>div:first-child]:shrink-0 [&>div:first-child]:bg-foreground/30">
        {body}
      </DrawerContent>
    </Drawer> : <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {open && <DialogContent onKeyDown={(event) => {
        // A TV remote's Back closes the popup instead of leaving the page.
        if (isRemoteBack(event)) { event.preventDefault(); setOpen(false); }
      }} data-tv={tv || undefined} className={cn("flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:w-[calc(100%_-_2rem)] sm:max-w-3xl [&>button:last-child]:right-2 [&>button:last-child]:top-2 [&>button:last-child]:flex [&>button:last-child]:h-11 [&>button:last-child]:w-11 [&>button:last-child]:items-center [&>button:last-child]:justify-center",
        tv && "tv-ui sm:max-w-4xl")}>
        {body}
      </DialogContent>}
    </Dialog>}
  </div>;
}

export default function DeferredWatchSources(props: DetailWatchProps) {
  return <DeferredContent key={`${props.contentType}:${props.contentId}:${props.variant}:${props.season}:${props.episode}`} {...props} />;
}
