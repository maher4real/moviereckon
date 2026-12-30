/**
 * GET /api/auth/me
 * Get current authenticated user
 */
import type { VercelRequest, VercelResponse } from "@/backend/api/lib/http";
import { getUserFromRequest, getUserById } from "@/backend/services/auth/auth.js";
import { enforceRequestRateLimit } from "@/backend/middleware/request-rate-limit.js";
import { getClientIp } from "@/backend/middleware/rate-limit.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const clientIp = getClientIp(req);
    if (
      await enforceRequestRateLimit({
        req,
        res,
        route: "auth_me",
        reason: "session_lookup_limit",
        errorMessage: "Too many session checks. Please try again shortly.",
        rules: [
          {
            key: `auth:me:ip:${clientIp}`,
            maxRequests: 120,
            windowMs: 5 * 60 * 1000,
            metadataKey: "ip",
          },
        ],
      })
    ) {
      return;
    }

    const userPayload = await getUserFromRequest(req);

    if (!userPayload) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    // Get full user from database
    const user = await getUserById(userPayload.id);

    if (!user) {
      return res.status(401).json({ error: "User not found" });
    }

    return res.status(200).json({ user });
  } catch (error) {
    console.error("Get user error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
