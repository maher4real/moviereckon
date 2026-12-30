/**
 * Auth Router - Consolidated serverless function
 * Routes: /api/auth/login, /api/auth/register, /api/auth/refresh, /api/auth/me,
 * /api/auth/logout, /api/auth/availability, /api/auth/google-start, /api/auth/google-callback,
 * /api/auth/google-one-tap,
 * /api/auth/verify-email (6-digit code), /api/auth/resend-verification (new code),
 * /api/auth/forgot-password, /api/auth/reset-password
 */
import type { VercelRequest, VercelResponse } from "./lib/http";
import { installGlobalSafeLogging } from "@/shared/utils/safeLogging";
import availabilityHandler from "@/backend/api/handlers/auth/availability.js";
import loginHandler from "@/backend/api/handlers/auth/login.js";
import refreshHandler from "@/backend/api/handlers/auth/refresh.js";
import meHandler from "@/backend/api/handlers/auth/me.js";
import logoutHandler from "@/backend/api/handlers/auth/logout.js";
import googleStartHandler from "@/backend/api/handlers/auth/google-start.js";
import googleCallbackHandler from "@/backend/api/handlers/auth/google-callback.js";
import googleOneTapHandler from "@/backend/api/handlers/auth/google-one-tap.js";
import resendVerificationHandler from "@/backend/api/handlers/auth/resend-verification.js";
import {
  buildVerificationStep,
  deliverVerificationCode,
} from "@/backend/api/handlers/auth/verification-code-delivery.js";
import forgotPasswordHandler from "@/backend/api/handlers/auth/forgot-password.js";
import resetPasswordHandler from "@/backend/api/handlers/auth/reset-password.js";
import {
  applyApiCors,
  applyDefaultSecurityHeaders,
  applyNoStoreHeaders,
  hasAjaxHeader,
  isStateChangingMethod,
  isTrustedRequestOrigin,
} from "@/backend/middleware/cors.js";
import { emitSecurityEvent } from "@/backend/middleware/abuse-telemetry.js";
import { consumeRateLimit, getClientIp, RateLimitUnavailableError } from "@/backend/middleware/rate-limit.js";
import { normalizeUserRole } from "@/backend/services/auth/auth.js";
import { getConfiguredAuthBaseURL } from "@/backend/services/auth/auth-base-url.js";
import {
  enforceLoginForwardingPolicy,
  enforceRegistrationForwardingPolicy,
} from "@/backend/services/auth/auth-forwarding-policy.js";
import {
  deleteUnverifiedAccount,
  findEmailAccount,
  verifyEmailCode,
} from "@/backend/services/auth/email-verification-service.js";
import { normalizeVerificationCode } from "@/backend/services/auth/email-verification-code.js";
import { sanitizeEmailAddress } from "./lib/input.js";
import { enforceRequestRateLimit, hashRateLimitValue } from "@/backend/middleware/request-rate-limit.js";

installGlobalSafeLogging();

function getSingleHeader(
  headers: VercelRequest["headers"],
  name: string,
): string | null {
  const normalized = headers as Record<string, string | string[] | undefined>;
  const raw = normalized[name] ?? normalized[name.toLowerCase()] ?? normalized[name.toUpperCase()];
  if (raw == null) return null;
  if (Array.isArray(raw)) return raw[0] || null;
  return raw;
}

function createForwardHeaders(req: VercelRequest): Headers {
  const headers = new Headers();

  const userAgent = getSingleHeader(req.headers, "user-agent");
  if (userAgent) headers.set("user-agent", userAgent);

  const accept = getSingleHeader(req.headers, "accept");
  if (accept) headers.set("accept", accept);

  const contentType = getSingleHeader(req.headers, "content-type");
  if (contentType) headers.set("content-type", contentType);

  const xRequestedWith = getSingleHeader(req.headers, "x-requested-with");
  if (xRequestedWith) headers.set("x-requested-with", xRequestedWith);

  const referer = getSingleHeader(req.headers, "referer");
  if (referer) headers.set("referer", referer);

  const authorization = getSingleHeader(req.headers, "authorization");
  if (authorization) headers.set("authorization", authorization);

  const cookie = getSingleHeader(req.headers, "cookie");
  if (cookie) headers.set("cookie", cookie);

  headers.set("origin", getConfiguredAuthBaseURL());

  return headers;
}

async function callBetterAuth(
  req: VercelRequest,
  route: string,
  options: {
    method?: "GET" | "POST";
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
) {
  const method = options.method || "POST";
  const headers = createForwardHeaders(req);
  const endpoint = new URL(`${getConfiguredAuthBaseURL()}/api/better-auth${route}`);

  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value == null) continue;
      endpoint.searchParams.set(key, value);
    }
  }

  const hasBody = method === "POST" && options.body !== undefined;
  if (hasBody) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(endpoint.toString(), {
    method,
    headers,
    body: hasBody ? JSON.stringify(options.body) : undefined,
    redirect: "manual",
  });

  const responseText = await response.text();
  let payload: unknown = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    payload = { raw: responseText };
  }

  const setCookieHeaderProvider =
    response.headers as Headers & { getSetCookie?: () => string[] };
  const setCookieValues =
    (typeof setCookieHeaderProvider.getSetCookie === "function"
      ? setCookieHeaderProvider.getSetCookie()
      : []) || [];

  const singleSetCookie = response.headers.get("set-cookie");
  const effectiveSetCookies =
    setCookieValues.length > 0
      ? setCookieValues
      : singleSetCookie
        ? [singleSetCookie]
        : [];

  return {
    ok: response.ok,
    status: response.status,
    payload,
    response,
    setCookies: effectiveSetCookies,
  };
}

function betterAuthError(payload: unknown, fallback = "Authentication failed"): string {
  if (typeof payload === "string") {
    return payload;
  }

  if (payload && typeof payload === "object") {
    const messageContainer = payload as Record<string, unknown>;

    if (typeof messageContainer.error === "string") {
      return messageContainer.error;
    }

    if (
      messageContainer.error &&
      typeof messageContainer.error === "object" &&
      "message" in messageContainer.error &&
      typeof (messageContainer.error as Record<string, unknown>).message === "string"
    ) {
      return String((messageContainer.error as Record<string, unknown>).message);
    }

    if (typeof messageContainer.message === "string") {
      return messageContainer.message;
    }
  }

  return fallback;
}

function betterAuthErrorCode(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const container = payload as Record<string, unknown>;
  if (typeof container.code === "string") return container.code;
  if (container.error && typeof container.error === "object") {
    const nested = (container.error as Record<string, unknown>).code;
    if (typeof nested === "string") return nested;
  }
  return "";
}

const VERIFY_CODE_ERRORS = {
  expired: {
    status: 400,
    code: "code_expired",
    error: "This code has expired. Request a new one.",
  },
  invalid: {
    status: 400,
    code: "code_invalid",
    error: "That code is incorrect. Check the email and try again.",
  },
  too_many_attempts: {
    status: 429,
    code: "too_many_attempts",
    error: "Too many incorrect attempts. Request a new code.",
  },
  not_found: {
    status: 400,
    code: "code_invalid",
    error: "That code is incorrect. Check the email and try again.",
  },
} as const;

function normalizeDate(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  return null;
}

function normalizeBetterAuthUser(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const u = payload as Record<string, unknown>;
  const additionalFields =
    u.additionalFields && typeof u.additionalFields === "object"
      ? (u.additionalFields as Record<string, unknown>)
      : null;

  const id =
    typeof u.id === "string"
      ? u.id
      : typeof u._id === "string"
        ? u._id
        : "";
  const email = typeof u.email === "string" ? u.email : "";
  const username =
    typeof u.username === "string"
      ? u.username
      : typeof u.name === "string"
        ? u.name
        : "";

  if (!id || !email || !username) {
    return null;
  }

  const rawRole =
    typeof u.role === "string"
      ? u.role
      : typeof additionalFields?.role === "string"
        ? additionalFields.role
        : "user";

  return {
    id,
    email,
    username,
    role: normalizeUserRole(rawRole),
    avatar_url:
      typeof u.avatar_url === "string"
        ? u.avatar_url
        : typeof u.image === "string"
          ? u.image
          : null,
    created_at: normalizeDate(u.created_at) || normalizeDate(u.createdAt),
    updated_at: normalizeDate(u.updated_at) || normalizeDate(u.updatedAt),
    emailVerified:
      typeof u.email_verified === "boolean"
        ? u.email_verified
        : typeof u.emailVerified === "boolean"
          ? u.emailVerified
          : false,
  };
}

function mapUserBody(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const user = normalizeBetterAuthUser((payload as Record<string, unknown>).user);
  if (!user) return null;

  return {
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      avatar_url: user.avatar_url,
      created_at: user.created_at,
      updated_at: user.updated_at,
      emailVerified: user.emailVerified,
    },
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyDefaultSecurityHeaders(res);
  const { originAllowed } = applyApiCors(req, res);

  if (req.method === "OPTIONS") {
    if (!originAllowed) {
      emitSecurityEvent({
        type: "cors_origin_blocked",
        outcome: "blocked",
        route: "auth_router",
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
      route: "auth_router",
      reason: "origin_not_allowed",
      req,
    });
    return res.status(403).json({ error: "Origin not allowed" });
  }

  applyNoStoreHeaders(res);

  const method = (req.method || "GET").toUpperCase();
  const routeRateLimit = await consumeRateLimit(
    `auth:router:${getClientIp(req)}:${method}`,
    isStateChangingMethod(method) ? 160 : 420,
    5 * 60 * 1000,
  );
  if (!routeRateLimit.allowed) {
    emitSecurityEvent({
      type: "rate_limit_blocked",
      outcome: "blocked",
      route: "auth_router",
      reason: "router_limit",
      req,
      metadata: { source: routeRateLimit.source },
    });
    const retryAfter = Math.max(routeRateLimit.retryAfterSeconds, 30);
    res.setHeader("Retry-After", String(retryAfter));
    return res
      .status(429)
      .json({ error: "Too many auth requests. Please try again shortly." });
  }

  if (isStateChangingMethod(method)) {
    if (
      !isTrustedRequestOrigin(req, {
        allowRefererFallback: true,
        allowMissingOriginForSafeMethods: false,
      })
    ) {
      emitSecurityEvent({
        type: "csrf_origin_blocked",
        outcome: "blocked",
        route: "auth_router",
        reason: "untrusted_origin",
        req,
      });
      return res.status(403).json({ error: "Invalid request origin" });
    }

    if (!hasAjaxHeader(req)) {
      emitSecurityEvent({
        type: "csrf_header_missing",
        outcome: "blocked",
        route: "auth_router",
        reason: "missing_x_requested_with",
        req,
      });
      return res.status(403).json({ error: "Missing required request header" });
    }
  }

  // Parse the route from the URL
  const url = new URL(req.url || "", `http://${req.headers.host}`);
  const pathParts = url.pathname.split("/").filter(Boolean);
  const routeFromQuery = url.searchParams.get("route") || "";
  const routeFromPath = pathParts[2] || "";
  const route = routeFromQuery || routeFromPath;

  const forwardAndReturnCookies = (responseResult: Awaited<ReturnType<typeof callBetterAuth>>) => {
    if (responseResult.setCookies.length > 0) {
      res.setHeader("Set-Cookie", responseResult.setCookies);
    }
  };

  const fallbackLegacyAuth = async () => {
    switch (route) {
      case "login":
        return loginHandler(req, res);
      case "refresh":
        return refreshHandler(req, res);
      case "me":
        return meHandler(req, res);
      case "logout":
        return logoutHandler(req, res);
      case "forgot-password":
        return forgotPasswordHandler(req, res);
      case "reset-password":
        return resetPasswordHandler(req, res);
      default:
        return null;
    }
  };

  try {
    switch (route) {
      case "availability":
        return availabilityHandler(req, res);
      case "login": {
        try {
          const validated = await enforceLoginForwardingPolicy(req, res);
          if (!validated) return;
          const result = await callBetterAuth(req, "/sign-in/email", {
            method: "POST",
            body: validated,
          });
          forwardAndReturnCookies(result);

          if (!result.ok && betterAuthErrorCode(result.payload) === "EMAIL_NOT_VERIFIED") {
            // The password was correct (Better Auth checks it first); the
            // address is unproven, so send a code and show the code step.
            const account = await findEmailAccount(validated.email);
            const outcome =
              account.state === "unverified"
                ? await deliverVerificationCode(req, {
                    email: validated.email,
                    username: account.username,
                  })
                : null;
            const resendAfter =
              outcome?.status === "cooldown" ? outcome.retryAfterSeconds : undefined;

            return res.status(403).json({
              error:
                outcome?.status === "failed"
                  ? outcome.message
                  : `Verify your email to sign in. Enter the 6-digit code sent to ${validated.email}.`,
              code: "email_not_verified",
              verification_sent: outcome?.status === "sent",
              verification: buildVerificationStep(validated.email, resendAfter),
            });
          }

          if (!result.ok) {
            return res
              .status(result.status)
              .json({ error: betterAuthError(result.payload) });
          }

          const userPayload = mapUserBody(result.payload);
          if (!userPayload) {
            return res.status(500).json({ error: "Invalid authentication response" });
          }

          return res.status(200).json({
            ...userPayload,
            session: "cookie",
          });
        } catch {
          return fallbackLegacyAuth();
        }
      }
      case "register": {
        const validated = await enforceRegistrationForwardingPolicy(req, res);
        if (!validated) return;

        try {
          // With verification required, Better Auth answers a duplicate
          // sign-up with a synthetic user; check first so we can say so.
          const existing = await findEmailAccount(validated.email);
          if (existing.state !== "missing") {
            return res.status(400).json({
              error:
                existing.state === "unverified"
                  ? "This email is registered but not verified yet. Sign in to get a new verification code."
                  : "Email already registered",
            });
          }

          const result = await callBetterAuth(req, "/sign-up/email", {
            method: "POST",
            body: {
              email: validated.email,
              password: validated.password,
              name: validated.username,
            },
          });
          forwardAndReturnCookies(result);

          if (!result.ok) {
            return res
              .status(result.status)
              .json({ error: betterAuthError(result.payload) });
          }

          const userPayload = mapUserBody(result.payload);
          if (!userPayload) {
            return res.status(500).json({ error: "Invalid authentication response" });
          }

          const outcome = await deliverVerificationCode(req, {
            email: validated.email,
            username: validated.username,
          });

          if (outcome.status !== "sent") {
            // Without a delivered code the account can never be verified, so
            // remove it and let the user sign up again.
            await deleteUnverifiedAccount(userPayload.user.id).catch((error) => {
              console.error("Failed to remove unverified account:", error);
            });
            if (outcome.status === "cooldown") {
              res.setHeader("Retry-After", String(outcome.retryAfterSeconds));
              return res.status(429).json({
                error: `Too many verification emails for this address. Try again in ${outcome.retryAfterSeconds} seconds.`,
                code: "resend_cooldown",
                retry_after_seconds: outcome.retryAfterSeconds,
              });
            }
            return res.status(outcome.httpStatus).json({
              error: outcome.message,
              code: outcome.code,
            });
          }

          return res.status(201).json({
            user: null,
            requires_email_verification: true,
            verification: buildVerificationStep(validated.email),
            message: `We sent a 6-digit code to ${validated.email}. Enter it to finish creating your account.`,
          });
        } catch (error) {
          if (error instanceof RateLimitUnavailableError) throw error;
          console.error("Registration error:", error);
          return res.status(503).json({
            error: "Sign up is temporarily unavailable. Please try again shortly.",
          });
        }
      }
      case "refresh": {
        try {
          const result = await callBetterAuth(req, "/get-session", { method: "GET" });
          forwardAndReturnCookies(result);

          const session =
            result.ok && result.payload && typeof result.payload === "object"
              ? (result.payload as Record<string, unknown>).user
              : null;

          if (!result.ok || !session) {
            return fallbackLegacyAuth();
          }

          const userPayload = mapUserBody({ user: session });
          if (!userPayload) {
            return fallbackLegacyAuth();
          }

          return res.status(200).json({
            ...userPayload,
            session: "cookie",
          });
        } catch {
          return fallbackLegacyAuth();
        }
      }
      case "me": {
        try {
          const result = await callBetterAuth(req, "/get-session", { method: "GET" });
          forwardAndReturnCookies(result);

          if (!result.ok) {
            return meHandler(req, res);
          }

          const session =
            result.payload && typeof result.payload === "object"
              ? (result.payload as Record<string, unknown>).user
              : null;
          const userPayload = mapUserBody({ user: session });
          if (!userPayload) {
            return meHandler(req, res);
          }

          return res.status(200).json(userPayload);
        } catch {
          return meHandler(req, res);
        }
      }
      case "logout": {
        try {
          const result = await callBetterAuth(req, "/sign-out", {
            method: "POST",
          });
          forwardAndReturnCookies(result);

          if (!result.ok) {
            return fallbackLegacyAuth();
          }

          return res.status(200).json({ message: "Logged out successfully" });
        } catch {
          return logoutHandler(req, res);
        }
      }
      case "google-start":
        return googleStartHandler(req, res);
      case "google-callback":
        return googleCallbackHandler(req, res);
      case "google-one-tap":
        return googleOneTapHandler(req, res);
      case "verify-email": {
        if (method !== "POST") {
          return res.status(405).json({ error: "Method not allowed" });
        }
        const email = sanitizeEmailAddress(req.body?.email);
        const code = normalizeVerificationCode(req.body?.code);
        if (!email || !code) {
          return res.status(400).json({
            error: "Enter the 6-digit code from your email.",
            code: "code_invalid",
          });
        }

        if (
          await enforceRequestRateLimit({
            req,
            res,
            route: "auth_verify_email",
            reason: "verify_email_code_limit",
            errorMessage: "Too many verification attempts. Please wait and try again.",
            minRetryAfterSeconds: 60,
            rules: [
              {
                key: `auth:verify-email-code:ip:${getClientIp(req)}`,
                maxRequests: 30,
                windowMs: 60 * 60 * 1000,
                metadataKey: "ip",
              },
              {
                key: `auth:verify-email-code:email:${hashRateLimitValue(email)}`,
                maxRequests: 15,
                windowMs: 60 * 60 * 1000,
                metadataKey: "email",
              },
            ],
          })
        ) {
          return;
        }

        const verified = await verifyEmailCode({
          email,
          code,
          cookieHeader: getSingleHeader(req.headers, "cookie"),
        });

        if (!verified.ok) {
          const failure = VERIFY_CODE_ERRORS[verified.reason];
          return res.status(failure.status).json({ error: failure.error, code: failure.code });
        }

        if (verified.setCookies.length > 0) {
          res.setHeader("Set-Cookie", verified.setCookies);
        }
        const userPayload = mapUserBody({ user: verified.user });
        return res.status(200).json({
          ...(userPayload ?? { user: null }),
          session: "cookie",
          message: "Email verified.",
        });
      }
      case "resend-verification":
        if (method !== "POST") {
          return res.status(405).json({ error: "Method not allowed" });
        }
        return resendVerificationHandler(req, res);
      case "forgot-password": {
        const email =
          typeof req.body?.email === "string" ? req.body.email : "";
        try {
          const result = await callBetterAuth(req, "/request-password-reset", {
            method: "POST",
            body: { email },
          });
          forwardAndReturnCookies(result);

          if (!result.ok) {
            return res
              .status(result.status)
              .json({ error: betterAuthError(result.payload) });
          }

          return res.status(200).json({
            message: "If an account exists for that email, we sent password reset instructions.",
          });
        } catch {
          return forgotPasswordHandler(req, res);
        }
      }
      case "reset-password": {
        try {
          const token =
            typeof req.body?.token === "string" ? req.body.token : "";
          const password =
            typeof req.body?.password === "string" ? req.body.password : "";
          const email =
            typeof req.body?.email === "string" ? req.body.email : "";

          const result = await callBetterAuth(req, "/reset-password", {
            method: "POST",
            body: {
              token,
              password,
              newPassword: password,
              email,
            },
          });
          forwardAndReturnCookies(result);

          if (!result.ok) {
            return res
              .status(result.status)
              .json({ error: betterAuthError(result.payload) });
          }

          return res.status(200).json({
            message: "Password reset successfully. You can sign in now.",
          });
        } catch {
          return resetPasswordHandler(req, res);
        }
      }
      default:
        return res.status(404).json({ error: `Auth route not found: ${route}` });
    }
  } catch (error) {
    if (error instanceof RateLimitUnavailableError) throw error;
    console.error("Auth router error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
