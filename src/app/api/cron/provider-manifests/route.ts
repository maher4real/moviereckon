import { timingSafeEqual } from "node:crypto";
import { saveSettings } from "@/backend/providers/core/settings";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const expected = Buffer.from(`Bearer ${secret}`);
  const auth = Buffer.from(request.headers.get("authorization") || "");
  if (!secret || secret.length < 32 || expected.length !== auth.length || !timingSafeEqual(auth, expected)) {
    return new Response(null, { status: 401 });
  }
  const { repos } = await saveSettings({ op: "refresh" });
  return Response.json({ refreshed: repos.filter(repo => !repo.stale).length, total: repos.length });
}
