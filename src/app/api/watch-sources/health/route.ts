import { hostHealth } from "@/backend/services/watchSources/cacheStore";

export const runtime = "nodejs";

const MAX_HOSTS = 40;
// Lowercase hostnames only: no ports, paths or credentials.
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Recent link-check success per host, so clients can check reliable hosts first. */
export async function GET(request: Request) {
  const hosts = [...new Set((new URL(request.url).searchParams.get("hosts") || "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean))];
  if (!hosts.length || hosts.length > MAX_HOSTS || !hosts.every((host) => HOSTNAME.test(host))) {
    return Response.json({ error: `Provide 1–${MAX_HOSTS} comma-separated hostnames` }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const health = await hostHealth(hosts);
  return Response.json({ hosts: health }, { headers: {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600", "X-Content-Type-Options": "nosniff",
  } });
}
