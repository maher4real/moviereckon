import { useEffect, useRef } from "react";
import type { WatchEmbed } from "@/shared/lib/watchEmbeds";
import { Button } from "./ui/button";

export default function EmbeddedWatchPlayer({ embed, title, onClose }: {
  embed: WatchEmbed;
  title: string;
  onClose: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    container.current?.focus({ preventScroll: true });
    container.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return <div ref={container} tabIndex={-1} aria-label={`Server ${embed.server} player`} className="mb-4 scroll-mt-24 space-y-2">
    <iframe src={embed.url} title={`${title} · Server ${embed.server}`}
      className="aspect-video w-full rounded-lg border-0 bg-black"
      allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
      allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="ghost" onClick={onClose}>Close player</Button>
      <Button variant="outline" asChild>
        <a href={embed.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          Open Server {embed.server} in a new tab
        </a>
      </Button>
    </div>
  </div>;
}
