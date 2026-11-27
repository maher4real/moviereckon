import { lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DirectMediaSource, WatchSourceIdentity } from "@/shared/types/watchSources";
import { resolveWatchLink } from "@/frontend/lib/mongodbClient";
import { Button } from "./ui/button";
import LoadingIndicator from "./LoadingIndicator";

const VideoJsWatchPlayer = lazy(() => import("./VideoJsWatchPlayer"));

export interface InlinePlayback {
  files?: DirectMediaSource[];
  saved?: WatchSourceIdentity & { linkId: string };
}

export default function InlineWatchOption({ title, files, saved, onClose }: InlinePlayback & { title: string; onClose: () => void }) {
  const resolved = useQuery({
    queryKey: ["in-app-playback", saved],
    queryFn: ({ signal }) => resolveWatchLink({ contentId: saved!.contentId, contentType: saved!.contentType }, saved!.linkId, signal, true),
    enabled: !!saved,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const sources = files ?? resolved.data;
  return <div className="space-y-2">
    {resolved.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      This stream couldn’t be loaded.
      <Button type="button" variant="outline" onClick={() => void resolved.refetch()}>Retry</Button>
    </div> : sources?.length ? <Suspense fallback={<LoadingIndicator label="Opening player…" />}>
      <VideoJsWatchPlayer title={title} sources={sources} />
    </Suspense> : <LoadingIndicator label="Preparing stream…" />}
    <Button type="button" variant="ghost" onClick={onClose}>Close player</Button>
  </div>;
}
