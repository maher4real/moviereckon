import { useEffect, useRef, useState } from "react";
import { Clock, Download, RefreshCw } from "lucide-react";
import type { ResolvedDownload, WatchSourceIdentity, WatchSourceLink } from "@/shared/types/watchSources";
import { resolveDownloadLink } from "@/frontend/api";
import { cn } from "@/shared/utils/cn";
import { Button } from "@/frontend/components/ui/button";
import WatchMetaChips, { QualityHeading, WatchSpecChips, watchLinkScope } from "@/frontend/features/watch/WatchMetaChips";

export function fileSpecs(file: ResolvedDownload) {
  const name = file.filename.replaceAll("_", ".");
  const extension = name.match(/\.(mp4|webm|mkv|mov|avi|zip|rar|7z)$/i)?.[1].toUpperCase();
  const features = name.match(/\b(?:2160p|1080p|720p|480p|HDR10|HDR|SDR|Atmos|DDP[257]\.1|AAC|DTS|BluRay|WEB-DL)\b/gi) ?? [];
  const bytes = file.sizeBytes;
  const size = bytes ? bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB` : null;
  return [...new Set([extension, ...features.map((feature) => /^\d+p$/i.test(feature) ? feature.toLowerCase() : feature.toUpperCase()), size]
    .filter((value): value is string => !!value))];
}

export function fileDetails(file: ResolvedDownload) {
  return fileSpecs(file).join(" · ");
}

export default function ResolveDownloadButton({ link, identity, hideScope = false, className, initialFiles = [], onUnavailable }: { link: WatchSourceLink; identity: WatchSourceIdentity; hideScope?: boolean; className?: string; initialFiles?: ResolvedDownload[]; onUnavailable?: () => void }) {
  const [pending, setPending] = useState(false);
  // Checked files may be older than their signed URLs; start from "Get link" once they lapse.
  const [files, setFiles] = useState<ResolvedDownload[]>(() => initialFiles.filter((file) => !file.expiresAt || Date.parse(file.expiresAt) > Date.now() + 5000));
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!files.some((file) => file.expiresAt)) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [files]);
  const available = files.filter((file) => !file.expiresAt || Date.parse(file.expiresAt) > clock + 5000);
  async function resolve() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true); setError(null); setFiles([]);
    try {
      const next = await resolveDownloadLink(identity, link.id, controller.signal);
      if (!controller.signal.aborted) {
        setClock(Date.now()); setFiles(next);
        if (!next.length) { setError("This link is taking a break. Try another option."); onUnavailable?.(); }
      }
    } catch {
      if (!controller.signal.aborted) { setError("Couldn’t get this download. Try again or choose another option."); onUnavailable?.(); }
    } finally {
      if (!controller.signal.aborted) { setPending(false); request.current = null; }
    }
  }
  const scope = link.scope === "episode" ? `S${link.season} E${link.episode}` : link.scope === "season" ? `Season ${link.season} pack` : "";
  const label = [scope, link.quality || "Standard", link.codec].filter(Boolean).join(" · ");
  return <div className={cn("min-w-0 space-y-1.5", className)}>
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
      <div className="contents">
        <QualityHeading link={link} />
        <WatchMetaChips className="col-span-2 row-start-2" link={link} skip={[link.quality, available.some((file) => file.sizeBytes) ? link.size : null, hideScope ? watchLinkScope(link) : null]} />
      </div>
      {files.length ? <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => void resolve()}
        className="col-start-2 row-start-1 min-h-9 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs text-muted-foreground hover:text-foreground" aria-label={`Get link: ${label}`} title="Get a fresh link">
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />Refresh
      </Button> : <Button type="button" disabled={pending} onClick={() => void resolve()}
        className="col-start-2 row-start-1 min-h-11 shrink-0 gap-2 rounded-lg" aria-label={`Get link: ${label}`}>
        <Download className="h-4 w-4" aria-hidden="true" />{pending ? "Getting ready…" : "Get link"}
      </Button>}
    </div>
    {pending && <div role="status" aria-label="Getting your download ready" className="relative h-1 w-full overflow-hidden rounded-full bg-foreground/10">
      <div className="watch-search-sweep absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-to-r from-primary/0 via-primary to-primary/0" />
    </div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {files.length > 0 && available.length === 0 && <p role="status" className="text-sm text-muted-foreground">This link expired. Refresh for a fresh one.</p>}
    {available.length > 0 && <div className="space-y-2">
      <p role="status" className="sr-only">Ready to download.</p>
      {available.map((file, index) => <div key={file.url} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/50 pt-1.5">
        <div className="min-w-0 flex-1 basis-28"><WatchSpecChips specs={fileSpecs(file).filter((spec) => ![link.quality, ...(link.formats ?? [])].some((value) => value?.toLowerCase() === spec.toLowerCase()))} /></div>
        <a href={file.url} download target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
          className="group ml-auto flex min-h-10 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-primary-foreground shadow-sm shadow-primary/20 transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          <Download className="h-4 w-4 shrink-0 transition-transform group-hover:translate-y-0.5" aria-hidden="true" />
          <span className="text-sm font-semibold">Download{available.length > 1 ? ` · Option ${index + 1}` : ""}</span>
        </a>
        {file.expiresAt && <ExpiryNote expiresAt={file.expiresAt} now={clock} />}
      </div>)}
    </div>}
  </div>;
}

function ExpiryNote({ expiresAt, now }: { expiresAt: string; now: number }) {
  const minutes = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 60_000));
  const soon = minutes < 10;
  const at = new Date(expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return <p className={cn("flex w-full items-center gap-1.5 text-[11px]", soon ? "text-amber-400" : "text-muted-foreground")}>
    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
    {minutes < 1 ? "Expires in under a minute" : minutes < 60 ? `Expires in ${minutes} min` : `Expires at ${at}`}
  </p>;
}
