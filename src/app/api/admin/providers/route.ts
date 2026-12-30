import { getUserFromRequest, userHasRoleAtLeast } from "@/backend/services/auth/auth";
import { consumeRateLimit } from "@/backend/middleware/rate-limit";
import { hasAjaxHeader, isTrustedRequestOrigin } from "@/backend/middleware/cors";
import type { VercelRequest } from "@/backend/api/lib/http";
import { action, readSettings, saveSettings } from "@/backend/providers/core/settings";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function handle(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user || !await userHasRoleAtLeast(user, "admin")) return reply({ error: "Admin access required" }, 403);
  if (request.method === "GET") return reply(await readSettings());
  const context = { method: "POST", headers: Object.fromEntries(request.headers) } as VercelRequest;
  if (!hasAjaxHeader(context) || !isTrustedRequestOrigin(context, { allowRefererFallback: false })) return reply({ error: "Invalid origin" }, 403);
  const limit = await consumeRateLimit(`provider_settings:${user.id}`, 20, 60_000);
  if (!limit.allowed) return reply({ error: "Try again in a minute" }, 429);
  const input = action.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply({ error: "Use a raw GitHub manifest.json URL." }, 400);
  try { return reply(await saveSettings(input.data)); }
  catch { return reply({ error: "Could not save. Reload and check for a duplicate or incompatible manifest." }, 409); }
}
export { handle as GET, handle as POST };
