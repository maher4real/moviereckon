import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  legacyLogin: vi.fn(),
  findEmailAccount: vi.fn(),
  sendEmailVerificationCode: vi.fn(),
  deleteUnverifiedAccount: vi.fn(),
  verifyEmailCode: vi.fn(),
  resendVerification: vi.fn(),
  legacyRefresh: vi.fn(),
  legacyMe: vi.fn(),
  legacyLogout: vi.fn(),
  googleStart: vi.fn(),
  googleCallback: vi.fn(),
  googleOneTap: vi.fn(),
}));

vi.mock("@/backend/api/handlers/auth/login.js", () => ({ default: mocks.legacyLogin }));
vi.mock("@/backend/api/handlers/auth/refresh.js", () => ({ default: mocks.legacyRefresh }));
vi.mock("@/backend/api/handlers/auth/me.js", () => ({ default: mocks.legacyMe }));
vi.mock("@/backend/api/handlers/auth/logout.js", () => ({ default: mocks.legacyLogout }));
vi.mock("@/backend/api/handlers/auth/google-start.js", () => ({ default: mocks.googleStart }));
vi.mock("@/backend/api/handlers/auth/google-callback.js", () => ({ default: mocks.googleCallback }));
vi.mock("@/backend/api/handlers/auth/google-one-tap.js", () => ({ default: mocks.googleOneTap }));

vi.mock("@/backend/api/handlers/auth/availability.js", () => ({ default: vi.fn() }));
vi.mock("@/backend/api/handlers/auth/resend-verification.js", () => ({ default: mocks.resendVerification }));
vi.mock("@/backend/services/auth/email-verification-service.js", () => ({
  findEmailAccount: mocks.findEmailAccount,
  sendEmailVerificationCode: mocks.sendEmailVerificationCode,
  deleteUnverifiedAccount: mocks.deleteUnverifiedAccount,
  verifyEmailCode: mocks.verifyEmailCode,
  describeEmailSendFailure: vi.fn((error: Error) => ({
    status: 503,
    code: "email_not_configured",
    message: `Real send failure: ${error.message}`,
  })),
}));
vi.mock("@/backend/middleware/request-rate-limit.js", () => ({
  enforceRequestRateLimit: vi.fn(async () => false),
  hashRateLimitValue: vi.fn((value: string) => value),
}));
vi.mock("@/backend/api/handlers/auth/forgot-password.js", () => ({ default: vi.fn() }));
vi.mock("@/backend/api/handlers/auth/reset-password.js", () => ({ default: vi.fn() }));
vi.mock("@/backend/middleware/cors.js", () => ({
  applyApiCors: vi.fn(() => ({ originAllowed: true })),
  applyDefaultSecurityHeaders: vi.fn(),
  applyNoStoreHeaders: vi.fn(),
  hasAjaxHeader: vi.fn(() => true),
  isStateChangingMethod: vi.fn((method: string) => method !== "GET"),
  isTrustedRequestOrigin: vi.fn(() => true),
}));
vi.mock("@/backend/middleware/rate-limit.js", () => ({
  RateLimitUnavailableError: class RateLimitUnavailableError extends Error {},
  consumeRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0, source: "local" })),
  getClientIp: vi.fn(() => "127.0.0.1"),
}));
vi.mock("@/backend/middleware/abuse-telemetry.js", () => ({ emitSecurityEvent: vi.fn() }));
vi.mock("@/backend/services/auth/auth.js", () => ({ normalizeUserRole: vi.fn((role: string) => role || "user") }));
vi.mock("@/backend/services/auth/auth-forwarding-policy.js", () => ({
  enforceLoginForwardingPolicy: vi.fn(async (_req, _res) => ({ email: "a@example.test", password: "Password123" })),
  enforceRegistrationForwardingPolicy: vi.fn(async (_req, _res) => ({ email: "a@example.test", password: "Password123", username: "alice" })),
}));
vi.mock("@/backend/services/auth/auth-base-url.js", () => ({ getConfiguredAuthBaseURL: vi.fn(() => "https://auth.example.test") }));
vi.mock("@/shared/utils/safeLogging", () => ({ installGlobalSafeLogging: vi.fn() }));

import handler from "./auth";
import { createMockResponse } from "@/test/mockResponse";

function response() {
  return createMockResponse() as any;
}

function request(route: string, method = "POST", body: Record<string, unknown> = {}) {
  return {
    method,
    url: `/api/auth/${route}`,
    headers: { host: "example.test", origin: "https://example.test", "x-requested-with": "XMLHttpRequest" },
    body,
  };
}

function fetchResponse(payload: unknown, status = 200, cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("set-cookie", cookie);
  return new Response(JSON.stringify(payload), { status, headers });
}

describe("legacy to Better Auth compatibility router", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn());
    mocks.findEmailAccount.mockResolvedValue({ state: "missing" });
    mocks.sendEmailVerificationCode.mockResolvedValue(undefined);
    mocks.deleteUnverifiedAccount.mockResolvedValue(undefined);
  });

  it("maps login response and forwards session cookie", async () => {
    vi.mocked(fetch).mockResolvedValue(fetchResponse({ user: {
      id: "507f1f77bcf86cd799439011", email: "a@example.test", name: "alice", role: "admin", emailVerified: true,
    } }, 200, "better-auth.session_token=value; HttpOnly; Path=/"));
    const res = response();
    await handler(request("login", "POST", { email: "a@example.test", password: "Password123" }) as never, res as never);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ user: { username: "alice", role: "admin" }, session: "cookie" });
    expect(res.headers.get("Set-Cookie")).toBeTruthy();
  });

  it.each([
    ["register", "/sign-up/email", 201, { email: "a@example.test", password: "Password123", username: "alice" }],
    ["forgot-password", "/request-password-reset", 200, { email: "a@example.test" }],
    ["reset-password", "/reset-password", 200, { email: "a@example.test", token: "token", password: "Password123" }],
  ])("maps %s to Better Auth endpoint", async (route, endpoint, expectedStatus, body) => {
    const payload = route === "register" ? { token: null, user: {
      id: "507f1f77bcf86cd799439011", email: "a@example.test", name: "alice", role: "user", emailVerified: false,
    } } : { status: true };
    vi.mocked(fetch).mockResolvedValue(fetchResponse(payload));
    const res = response();
    await handler(request(route, "POST", body) as never, res as never);
    expect(res.statusCode).toBe(expectedStatus);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toContain(endpoint);
  });

  it("maps session lookup for me and refresh", async () => {
    const payload = { user: {
      id: "507f1f77bcf86cd799439011", email: "a@example.test", name: "alice", role: "user", emailVerified: true,
    } };
    for (const route of ["me", "refresh"]) {
      vi.mocked(fetch).mockResolvedValueOnce(fetchResponse(payload));
      const res = response();
      await handler(request(route, "GET") as never, res as never);
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({ user: { email: "a@example.test" } });
    }
  });

  it("maps logout and keeps Google OAuth on legacy proven handlers", async () => {
    vi.mocked(fetch).mockResolvedValue(fetchResponse({ success: true }));
    const logoutRes = response();
    await handler(request("logout") as never, logoutRes as never);
    expect(logoutRes.statusCode).toBe(200);

    const googleRes = response();
    await handler(request("google-start", "GET") as never, googleRes as never);
    expect(mocks.googleStart).toHaveBeenCalled();
  });

  it("falls back to legacy login when Better Auth is unavailable", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("unavailable"));
    const res = response();
    await handler(request("login", "POST", { email: "a@example.test", password: "Password123" }) as never, res as never);
    expect(mocks.legacyLogin).toHaveBeenCalled();
  });

  it("ignores hostile destination headers while forwarding credentials to configured auth origin", async () => {
    vi.mocked(fetch).mockResolvedValue(fetchResponse({ user: {
      id: "507f1f77bcf86cd799439011", email: "a@example.test", name: "alice", role: "user", emailVerified: true,
    } }));
    const req = request("login", "POST", { email: "a@example.test", password: "Password123" });
    req.headers.host = "attacker.example";
    req.headers.origin = "https://attacker.example";
    Object.assign(req.headers, { cookie: "session=secret", authorization: "Bearer secret" });

    await handler(req as never, response() as never);

    const [destination, options] = vi.mocked(fetch).mock.calls[0];
    expect(destination).toBe("https://auth.example.test/api/better-auth/sign-in/email");
    const headers = options?.headers as Headers;
    expect(headers.get("origin")).toBe("https://auth.example.test");
    expect(headers.get("cookie")).toBe("session=secret");
    expect(headers.get("authorization")).toBe("Bearer secret");
  });

  describe("email verification codes", () => {
    const createdUser = {
      id: "507f1f77bcf86cd799439011", email: "a@example.test", name: "alice", role: "user", emailVerified: false,
    };

    it("signs up without a session and emails a 6-digit code", async () => {
      vi.mocked(fetch).mockResolvedValue(fetchResponse({ token: null, user: createdUser }));
      const res = response();

      await handler(request("register", "POST", {}) as never, res as never);

      expect(res.statusCode).toBe(201);
      expect(mocks.sendEmailVerificationCode).toHaveBeenCalledWith({
        email: "a@example.test",
        username: "alice",
      });
      expect(res.body).toMatchObject({
        user: null,
        requires_email_verification: true,
        verification: {
          email: "a@example.test",
          code_length: 6,
          expires_in_seconds: 600,
          resend_after_seconds: 60,
        },
      });
      expect(String(res.body.message)).toContain("6-digit code");
      expect(String(res.body.message)).not.toMatch(/link/i);
    });

    it("removes the new account and returns the real error when the code email fails", async () => {
      vi.mocked(fetch).mockResolvedValue(fetchResponse({ token: null, user: createdUser }));
      mocks.sendEmailVerificationCode.mockRejectedValue(new Error("No email provider configured"));
      const res = response();

      await handler(request("register", "POST", {}) as never, res as never);

      expect(res.statusCode).toBe(503);
      expect(res.body).toMatchObject({
        code: "email_not_configured",
        error: "Real send failure: No email provider configured",
      });
      expect(mocks.deleteUnverifiedAccount).toHaveBeenCalledWith(createdUser.id);
    });

    it("refuses sign-up for an address that already has an account", async () => {
      mocks.findEmailAccount.mockResolvedValue({ state: "verified", userId: "u1", username: "alice" });
      const res = response();

      await handler(request("register", "POST", {}) as never, res as never);

      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error: "Email already registered" });
      expect(fetch).not.toHaveBeenCalled();
      expect(mocks.sendEmailVerificationCode).not.toHaveBeenCalled();
    });

    it("blocks sign-in for an unverified account and sends a code", async () => {
      vi.mocked(fetch).mockResolvedValue(
        fetchResponse({ code: "EMAIL_NOT_VERIFIED", message: "Email not verified" }, 403),
      );
      mocks.findEmailAccount.mockResolvedValue({ state: "unverified", userId: "u1", username: "alice" });
      const res = response();

      await handler(request("login", "POST", {}) as never, res as never);

      expect(res.statusCode).toBe(403);
      expect(res.body).toMatchObject({
        code: "email_not_verified",
        verification_sent: true,
        verification: { email: "a@example.test", code_length: 6 },
      });
      expect(mocks.sendEmailVerificationCode).toHaveBeenCalledWith({
        email: "a@example.test",
        username: "alice",
      });
      expect(res.headers.get("Set-Cookie")).toBeFalsy();
    });

    it("rejects malformed codes before asking Better Auth", async () => {
      const res = response();
      await handler(
        request("verify-email", "POST", { email: "a@example.test", code: "12ab" }) as never,
        res as never,
      );
      expect(res.statusCode).toBe(400);
      expect(res.body.code).toBe("code_invalid");
      expect(mocks.verifyEmailCode).not.toHaveBeenCalled();
    });

    it.each([
      ["invalid", 400, "code_invalid"],
      ["expired", 400, "code_expired"],
      ["too_many_attempts", 429, "too_many_attempts"],
    ] as const)("maps a %s code to %i %s", async (reason, status, code) => {
      mocks.verifyEmailCode.mockResolvedValue({ ok: false, reason });
      const res = response();

      await handler(
        request("verify-email", "POST", { email: "a@example.test", code: "123456" }) as never,
        res as never,
      );

      expect(res.statusCode).toBe(status);
      expect(res.body.code).toBe(code);
      expect(res.headers.get("Set-Cookie")).toBeFalsy();
    });

    it("verifies a correct code, signs the user in and accepts pasted spacing", async () => {
      mocks.verifyEmailCode.mockResolvedValue({
        ok: true,
        setCookies: ["better-auth.session_token=abc; HttpOnly; Path=/"],
        user: { ...createdUser, emailVerified: true },
      });
      const res = response();

      await handler(
        request("verify-email", "POST", { email: "A@Example.test", code: "123 456" }) as never,
        res as never,
      );

      expect(mocks.verifyEmailCode).toHaveBeenCalledWith(
        expect.objectContaining({ email: "a@example.test", code: "123456" }),
      );
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({
        user: { email: "a@example.test", emailVerified: true },
        session: "cookie",
      });
      expect(res.headers.get("Set-Cookie")).toBeTruthy();
    });

    it("routes resend requests to the code resend handler", async () => {
      const res = response();
      await handler(request("resend-verification", "POST", { email: "a@example.test" }) as never, res as never);
      expect(mocks.resendVerification).toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});
