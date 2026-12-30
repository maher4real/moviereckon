/**
 * GET|POST /api/tmdb
 * Server-side TMDB proxy to avoid client-side provider key exposure.
 */
import type { VercelRequest, VercelResponse } from "./lib/http";
import { installGlobalSafeLogging } from "@/shared/utils/safeLogging";
import { applyReleasedOnlyPolicy, withReleasedOnlyParams } from "@/shared/lib/releaseFilter";
import {
  applyApiCors,
  applyDefaultSecurityHeaders,
  hasAjaxHeader,
  isTrustedRequestOrigin,
} from "@/backend/middleware/cors.js";
import { emitSecurityEvent } from "@/backend/middleware/abuse-telemetry.js";
import { consumeRateLimit, getClientIp, RateLimitUnavailableError } from "@/backend/middleware/rate-limit.js";

installGlobalSafeLogging();

const TMDB_BASE_URL = "https://api.themoviedb.org/3";

const ALLOWED_ENDPOINT_PATTERNS = [
  /^\/trending\/(movie|tv)\/(day|week)$/,
  /^\/(movie|tv)\/(popular|top_rated|now_playing|upcoming|on_the_air|airing_today)$/,
  /^\/discover\/(movie|tv)$/,
  /^\/(movie|tv)\/\d+$/,
  /^\/(movie|tv)\/\d+\/(credits|videos|similar|recommendations|watch\/providers|reviews|keywords)$/,
  /^\/movie\/\d+\/(release_dates|keywords)$/,
  /^\/tv\/\d+\/season\/\d+$/,
  /^\/person\/\d+$/,
  /^\/person\/\d+\/combined_credits$/,
  /^\/search\/(movie|tv|multi)$/,
  /^\/genre\/(movie|tv)\/list$/,
  /^\/watch\/providers\/(movie|tv)$/,
];

const FORBIDDEN_QUERY_PARAMS = new Set(["api_key"]);

function isAllowedEndpoint(endpoint: string): boolean {
  return ALLOWED_ENDPOINT_PATTERNS.some((pattern) => pattern.test(endpoint));
}

function getCacheProfile(endpoint: string): { sMaxAge: number; staleWhileRevalidate: number } {
  // Search — short CDN cache, query-specific results change fast.
  if (/^\/search\//.test(endpoint)) {
    return { sMaxAge: 120, staleWhileRevalidate: 300 };
  }

  // Genre/config lists rarely change — cache aggressively.
  if (/^\/genre\//.test(endpoint)) {
    return { sMaxAge: 86400, staleWhileRevalidate: 86400 };
  }

  // Provider catalogs are region-aware but change much more slowly than
  // title search results. The title-level watch/providers endpoint below
  // retains its shorter metadata profile.
  if (/^\/watch\/providers\//.test(endpoint)) {
    return { sMaxAge: 21600, staleWhileRevalidate: 86400 };
  }

  // Detailed metadata (credits, keywords, providers) changes infrequently.
  if (/^\/(movie|tv)\/\d+/.test(endpoint)) {
    return { sMaxAge: 1800, staleWhileRevalidate: 3600 };
  }

  // Trending/discover/list endpoints — cache longer, stale-while-revalidate covers freshness.
  return { sMaxAge: 600, staleWhileRevalidate: 1800 };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyDefaultSecurityHeaders(res);
  const { originAllowed } = applyApiCors(req, res);

  if (req.method === "OPTIONS") {
    if (!originAllowed) {
      emitSecurityEvent({
        type: "cors_origin_blocked",
        outcome: "blocked",
        route: "tmdb_proxy",
        reason: "preflight_origin_not_allowed",
        req,
      });
      return res.status(403).json({ error: "Origin not allowed" });
    }
    return res.status(204).end();
  }

  if (!originAllowed) {
    emitSecurityEvent({
      type: "cors_origin_blocked",
      outcome: "blocked",
      route: "tmdb_proxy",
      reason: "origin_not_allowed",
      req,
    });
    return res.status(403).json({ error: "Origin not allowed" });
  }

  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (
    !isTrustedRequestOrigin(req, {
      allowRefererFallback: true,
      allowMissingOriginForSafeMethods: false,
    })
  ) {
    emitSecurityEvent({
      type: "csrf_origin_blocked",
      outcome: "blocked",
      route: "tmdb_proxy",
      reason: "untrusted_origin",
      req,
    });
    return res.status(403).json({ error: "Invalid request origin" });
  }

  if (req.method === "POST" && !hasAjaxHeader(req)) {
    emitSecurityEvent({
      type: "csrf_header_missing",
      outcome: "blocked",
      route: "tmdb_proxy",
      reason: "missing_x_requested_with",
      req,
    });
    return res.status(403).json({ error: "Missing required request header" });
  }

  const contentType = req.headers["content-type"];
  if (
    req.method === "POST" &&
    typeof contentType === "string" &&
    !contentType.includes("application/json")
  ) {
    return res.status(415).json({ error: "Content-Type must be application/json" });
  }

  const tmdbApiKey = process.env.TMDB_API_KEY;
  if (!tmdbApiKey) {
    return res.status(500).json({ error: "TMDB API key is not configured" });
  }

  try {
    let endpoint = "";
    let params: Record<string, unknown> | undefined;

    if (req.method === "GET") {
      const rawEndpoint = req.query?.endpoint;
      endpoint =
        typeof rawEndpoint === "string"
          ? rawEndpoint.trim()
          : Array.isArray(rawEndpoint)
            ? String(rawEndpoint[0] || "").trim()
            : "";

      const queryParams: Record<string, string> = {};
      Object.entries(req.query || {}).forEach(([key, value]) => {
        if (key === "endpoint") return;
        const normalizedValue = Array.isArray(value) ? value[0] : value;
        if (normalizedValue === undefined || normalizedValue === null || normalizedValue === "") {
          return;
        }
        queryParams[key] = String(normalizedValue);
      });

      params = queryParams;
    } else {
      endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
      params = req.body?.params;
    }

    const clientIp = getClientIp(req);
    const ipRateLimit = await consumeRateLimit(`tmdb:ip:${clientIp}`, 180, 15 * 60 * 1000);
    const endpointRateLimit = await consumeRateLimit(
      `tmdb:endpoint:${clientIp}:${endpoint || "unknown"}`,
      50,
      5 * 60 * 1000,
    );
    if (!ipRateLimit.allowed || !endpointRateLimit.allowed) {
      emitSecurityEvent({
        type: "rate_limit_blocked",
        outcome: "blocked",
        route: "tmdb_proxy",
        reason: "proxy_limit",
        req,
        metadata: {
          endpoint: endpoint || "unknown",
          ip_source: ipRateLimit.source,
          endpoint_source: endpointRateLimit.source,
        },
      });
      const retryAfter = Math.max(ipRateLimit.retryAfterSeconds, endpointRateLimit.retryAfterSeconds, 60);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({ error: "Too many TMDB requests. Please try again later." });
    }

    if (!endpoint) {
      return res.status(400).json({ error: "Endpoint is required" });
    }

    if (!endpoint.startsWith("/") || endpoint.length > 120 || !isAllowedEndpoint(endpoint)) {
      return res.status(400).json({ error: "Endpoint not allowed" });
    }

    if (params !== undefined && (typeof params !== "object" || params === null || Array.isArray(params))) {
      return res.status(400).json({ error: "params must be an object" });
    }

    const url = new URL(`${TMDB_BASE_URL}${endpoint}`);
    url.searchParams.set("api_key", tmdbApiKey);

    if (params && typeof params === "object") {
      const entries = Object.entries(params);
      if (entries.length > 25) {
        return res.status(400).json({ error: "Too many query params" });
      }

      for (const [key, value] of entries) {
        if (!/^[a-zA-Z0-9_.]+$/.test(key)) {
          return res.status(400).json({ error: "Invalid query param key" });
        }

        if (FORBIDDEN_QUERY_PARAMS.has(key)) {
          return res.status(400).json({ error: `Query param not allowed: ${key}` });
        }

        if (value === undefined || value === null || value === "") continue;

        const normalizedValue = String(value);
        if (normalizedValue.length > 250) {
          return res.status(400).json({ error: `Query param too long: ${key}` });
        }

        url.searchParams.set(key, normalizedValue);
      }
    }

    // Hide unreleased titles outside upcoming views (adds a release-date cap to discover).
    for (const [key, value] of Object.entries(withReleasedOnlyParams(endpoint, params) ?? {})) {
      if (value !== params?.[key]) url.searchParams.set(key, String(value));
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const response = await fetch(url.toString(), { signal: controller.signal });
    clearTimeout(timeout);

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      return res.status(response.status).json({
        error:
          (payload && typeof payload === "object" && "status_message" in payload
            ? String((payload as Record<string, unknown>).status_message)
            : undefined) || `TMDB API Error: ${response.status}`,
      });
    }

    const cacheProfile = getCacheProfile(endpoint);
    res.setHeader(
      "Cache-Control",
      `public, s-maxage=${cacheProfile.sMaxAge}, stale-while-revalidate=${cacheProfile.staleWhileRevalidate}`,
    );

    return res.status(200).json(applyReleasedOnlyPolicy(endpoint, params, payload));
  } catch (error) {
    if (error instanceof RateLimitUnavailableError) throw error;
    console.error("TMDB proxy error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
