import { beforeEach, describe, expect, it, vi } from "vitest";

const findUserMock = vi.fn();
const comparePasswordMock = vi.fn();
const consumeRateLimitMock = vi.fn();
const verifyCaptchaTokenMock = vi.fn();
const insertRefreshTokenMock = vi.fn();

vi.mock("@/backend/database/mongodb.js", () => ({
  connectToDatabase: vi.fn(async () => ({
    db: {
      collection: vi.fn((name: string) => {
        if (name === "refresh_tokens") {
          return {
            insertOne: insertRefreshTokenMock,
          };
        }
        return {
          findOne: findUserMock,
        };
      }),
    },
  })),
}));

vi.mock("@/backend/services/auth/auth.js", () => ({
  comparePassword: comparePasswordMock,
  generateDeviceId: vi.fn(() => "device-id"),
  generateRefreshSessionId: vi.fn(() => "session-id"),
  generateTokens: vi.fn(() => ({
    accessToken: "access-token",
    refreshToken: "refresh-token",
  })),
  getDeviceIdFromRequest: vi.fn(() => "device-id"),
  getSessionFingerprintFromRequest: vi.fn(() => "fingerprint"),
  hashDeviceId: vi.fn(() => "hashed-device-id"),
  hashRefreshToken: vi.fn(() => "hashed-refresh-token"),
  normalizeUserRole: vi.fn(() => "user"),
  pruneRefreshTokensForUser: vi.fn(async () => undefined),
}));

vi.mock("@/backend/services/auth/cookies.js", () => ({
  setAuthCookies: vi.fn(),
  setDeviceCookie: vi.fn(),
}));

vi.mock("@/backend/middleware/rate-limit.js", () => ({
  consumeRateLimit: consumeRateLimitMock,
  getClientIp: vi.fn(() => "127.0.0.1"),
}));

vi.mock("@/backend/services/auth/captcha.js", () => ({
  verifyCaptchaToken: verifyCaptchaTokenMock,
}));

vi.mock("@/backend/middleware/abuse-telemetry.js", () => ({
  emitSecurityEvent: vi.fn(),
}));

function createResponse() {
  return {
    statusCode: 200,
    body: null as Record<string, unknown> | null,
    headers: new Map<string, string>(),
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      this.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers.set(name, value);
    },
  };
}

describe("login handler", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    consumeRateLimitMock.mockResolvedValue({
      allowed: true,
      retryAfterSeconds: 0,
      source: "local",
    });
    verifyCaptchaTokenMock.mockResolvedValue({ ok: true, error: null });
    insertRefreshTokenMock.mockResolvedValue({ acknowledged: true });
  });

  it("allows login without email verification (email verification disabled)", async () => {
    findUserMock.mockResolvedValue({
      _id: { toString: () => "user-1" },
      email: "user@example.com",
      username: "cinefan",
      role: "user",
      password_hash: "hashed-password",
      email_verified: false,
      avatar_url: null,
      created_at: "2026-03-01T00:00:00.000Z",
      updated_at: "2026-03-01T00:00:00.000Z",
    });
    comparePasswordMock.mockResolvedValue(true);

    const { default: handler } = await import("./login.js");
    const response = createResponse();

    await handler(
      {
        method: "POST",
        body: {
          email: "user@example.com",
          password: "Password123",
          captcha_token: "captcha-token",
        },
        headers: {},
      } as never,
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({
      user: {
        id: "user-1",
        email: "user@example.com",
        username: "cinefan",
      },
    });
    expect(comparePasswordMock).toHaveBeenCalledWith(
      "Password123",
      "hashed-password",
    );
  });

  it("keeps the response generic when the password is wrong for an unverified account", async () => {
    findUserMock.mockResolvedValue({
      _id: { toString: () => "user-1" },
      email: "user@example.com",
      username: "cinefan",
      role: "user",
      password_hash: "hashed-password",
      email_verified: false,
      avatar_url: null,
      created_at: "2026-03-01T00:00:00.000Z",
      updated_at: "2026-03-01T00:00:00.000Z",
    });
    comparePasswordMock.mockResolvedValue(false);

    const { default: handler } = await import("./login.js");
    const response = createResponse();

    await handler(
      {
        method: "POST",
        body: {
          email: "user@example.com",
          password: "WrongPassword123",
          captcha_token: "captcha-token",
        },
        headers: {},
      } as never,
      response as never,
    );

    expect(response.statusCode).toBe(401);
    expect(response.body).toMatchObject({
      error: "Invalid email or password",
    });
  });

  it("allows login without checking account verification status (email verification disabled)", async () => {
    findUserMock.mockResolvedValue({
      _id: { toString: () => "user-1" },
      email: "user@example.com",
      username: "cinefan",
      role: "user",
      password_hash: "hashed-password",
      emailVerified: false,
      email_verified: false,
      avatar_url: null,
      created_at: "2026-03-01T00:00:00.000Z",
      updated_at: "2026-03-01T00:00:00.000Z",
    });
    comparePasswordMock.mockResolvedValue(true);

    const { default: handler } = await import("./login.js");
    const response = createResponse();

    await handler(
      {
        method: "POST",
        body: {
          email: "user@example.com",
          password: "Password123",
          captcha_token: "captcha-token",
        },
        headers: {},
      } as never,
      response as never,
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({
      user: {
        id: "user-1",
        email: "user@example.com",
        username: "cinefan",
      },
    });
  });
});
