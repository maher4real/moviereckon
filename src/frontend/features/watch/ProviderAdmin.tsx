import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Plus } from "lucide-react";
import { fetchWithAuth } from "@/frontend/api/http";
import Header from "@/frontend/components/layout/Header";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import type { ProviderSettings } from "@/shared/types/providerSettings";

const key = ["admin-providers"];
async function settings(action?: Record<string, unknown>): Promise<ProviderSettings> {
  const res = await fetchWithAuth("/api/admin/providers", action ? { method: "POST", body: JSON.stringify(action) } : {});
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Provider settings unavailable");
  return data;
}

export default function ProviderAdmin() {
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const { data, error, isLoading } = useQuery({ queryKey: key, queryFn: () => settings(), retry: false });
  const save = useMutation({ mutationFn: settings, onSuccess: (next, action) => {
    client.setQueryData(key, next);
    if (action?.op === "add") setUrl("");
    void client.invalidateQueries({ queryKey: ["directory-files"] });
  } });
  const toggle = (name: string, enabled: boolean, label: string) =>
    <Button variant="outline" size="sm" disabled={save.isPending} aria-label={`${enabled ? "Disable" : "Enable"} ${label}`}
      onClick={() => save.mutate({ op: "toggle", name, enabled: !enabled })}>{enabled ? "Disable" : "Enable"}</Button>;
  return <><Header /><main className="mx-auto max-w-4xl space-y-8 px-5 pb-20 pt-28">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-bold tracking-tight">Watch providers</h1>
      <Button variant="outline" disabled={!data || save.isPending} onClick={() => save.mutate({ op: "refresh" })}>
        <RefreshCw className={save.isPending ? "animate-spin" : ""} />Refresh manifests</Button>
    </div>
    {isLoading && <p role="status">Loading providers…</p>}
    {(error || save.error) && <p role="alert" className="text-destructive">{(error || save.error)?.message}</p>}
    {data && <>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Nuvio repositories</h2>
        <p className="text-sm text-muted-foreground">Paste a raw GitHub manifest URL. Only supported entries run through local adapters. Refreshing updates metadata and leaves plugin code unchanged.</p>
        <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); save.mutate({ op: "add", url: url.trim() }); }}>
          <Input className="min-w-48 flex-1" type="url" aria-label="Manifest URL" required placeholder="https://raw.githubusercontent.com/…/manifest.json"
            value={url} onChange={e => setUrl(e.target.value)} />
          <Button disabled={save.isPending || !url.trim()}><Plus />Add repository</Button>
        </form>
        <ul className="divide-y rounded-xl border px-4">{data.repos.map(repo =>
          <li key={repo.manifest} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0 flex-1 basis-64">
              <a className="break-all font-semibold hover:underline" href={repo.manifest} target="_blank" rel="noreferrer">{repo.name}</a>
              <p className="text-sm text-muted-foreground">{repo.enabled ? "Enabled" : "Disabled"} · {repo.scrapers.filter(s => s.enabled).length} supported entries</p>
              <p className="text-xs text-muted-foreground">{repo.refreshed ? new Date(repo.refreshed).toLocaleString() : "Bundled snapshot"}</p>
              {repo.stale && <p className="text-sm text-amber-500">Refresh failed. Using previous snapshot.</p>}
            </div>
            {toggle(repo.manifest, repo.enabled, repo.name)}
            {repo.name.includes("/") && <Button size="sm" variant="ghost" disabled={save.isPending}
              onClick={() => save.mutate({ op: "remove", name: repo.manifest })}>Remove</Button>}
          </li>)}</ul>
      </section>
      <section className="flex items-center justify-between gap-4 rounded-xl border p-4">
        <div><h2 className="font-semibold">Plavio HD · {data.plavio ? "Enabled" : "Disabled"}</h2>
          <p className="text-sm text-muted-foreground">Experimental add-on. Sends IMDb lookups and accepts validated direct files only.</p></div>
        {toggle("plavio", data.plavio, "Plavio HD")}
      </section>
      <p role="status" className="text-sm text-muted-foreground">{save.isSuccess ? "Saved. Changes apply to new searches." : "Native catalogs and the 111477 fallback remain available."}</p>
    </>}
  </main></>;
}
