import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryAdapter } from "better-auth/adapters/memory";

type MemoryStore = Record<string, Record<string, unknown>[]>;

const store = vi.hoisted<MemoryStore>(() => ({
  user: [],
  session: [],
  account: [],
  verification: [],
}));
const sentCodes = vi.hoisted(() => [] as Array<{ toEmail: string; code: string; expiresInMinutes: number }>);
const sendMock = vi.hoisted(() => ({ impl: null as null | ((input: unknown) => Promise<void>) }));

vi.mock("@better-auth/mongo-adapter", () => ({
  mongodbAdapter: () => memoryAdapter(store),
}));
vi.mock("@/backend/database/mongodb.js", () => ({
  connectToDatabase: vi.fn(async () => ({ db: {} })),
}));
vi.mock("./email.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./email.js")>();
  return {
    ...actual,
    sendPasswordResetEmail: vi.fn(),
    sendVerificationCodeEmail: vi.fn(async (input: { toEmail: string; code: string; expiresInMinutes: number }) => {
      if (sendMock.impl) return sendMock.impl(input);
      sentCodes.push(input);
    }),
  };
});

const EMAIL = "new.user@example.test";
const PASSWORD = "Correct-Horse-42";

let service: typeof import("./email-verification-service");
let betterAuthModule: typeof import("@/backend/api/better-auth");

async function auth() {
  return betterAuthModule.getBetterAuthInstance();
}

async function signUp() {
  const instance = await auth();
  return instance.api.signUpEmail({ body: { email: EMAIL, password: PASSWORD, name: "newuser" } });
}

async function signIn() {
  const instance = await auth();
  return instance.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
}

function lastCode(): string {
  const last = sentCodes.at(-1);
  if (!last) throw new Error("no code was sent");
  return last.code;
}

function wrongCodeFor(code: string): string {
  return code === "000000" ? "111111" : "000000";
}

describe("email verification codes on Better Auth", () => {
  beforeAll(async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-that-is-at-least-32-characters-long");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    vi.stubEnv("NODE_ENV", "test");
    betterAuthModule = await import("@/backend/api/better-auth");
    service = await import("./email-verification-service");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    for (const rows of Object.values(store)) rows.length = 0;
    sentCodes.length = 0;
    sendMock.impl = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates the account unverified, without a session, and blocks sign-in", async () => {
    const result = await signUp();

    expect(result.token).toBeNull();
    expect(result.user.emailVerified).toBe(false);
    expect(store.session).toHaveLength(0);
    await expect(signIn()).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    await expect(service.findEmailAccount(EMAIL)).resolves.toMatchObject({ state: "unverified" });
  });

  it("emails a random 6-digit code valid for 10 minutes and stores only its hash", async () => {
    await signUp();

    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });

    expect(sentCodes).toHaveLength(1);
    expect(sentCodes[0]).toMatchObject({ toEmail: EMAIL, expiresInMinutes: 10 });
    expect(lastCode()).toMatch(/^\d{6}$/);

    expect(store.verification).toHaveLength(1);
    const row = store.verification[0] as { value: string; expiresAt: Date };
    expect(row.value).not.toContain(lastCode());
    const ttlMs = new Date(row.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(9 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it("verifies the account only with the correct code and signs the user in", async () => {
    await signUp();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const code = lastCode();

    await expect(
      service.verifyEmailCode({ email: EMAIL, code: wrongCodeFor(code), cookieHeader: null }),
    ).resolves.toEqual({ ok: false, reason: "invalid" });
    await expect(service.findEmailAccount(EMAIL)).resolves.toMatchObject({ state: "unverified" });

    const verified = await service.verifyEmailCode({ email: EMAIL, code, cookieHeader: null });

    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(verified.user).toMatchObject({ email: EMAIL, emailVerified: true });
    expect(verified.setCookies.join(";")).toContain("session_token");
    await expect(service.findEmailAccount(EMAIL)).resolves.toMatchObject({ state: "verified" });
    await expect(signIn()).resolves.toMatchObject({ user: { email: EMAIL } });
  });

  it("accepts a code only once", async () => {
    await signUp();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const code = lastCode();

    await expect(service.verifyEmailCode({ email: EMAIL, code, cookieHeader: null })).resolves.toMatchObject({ ok: true });
    await expect(service.verifyEmailCode({ email: EMAIL, code, cookieHeader: null })).resolves.toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("burns the code after 5 wrong attempts, even if the right code follows", async () => {
    await signUp();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const code = lastCode();
    const wrong = wrongCodeFor(code);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(service.verifyEmailCode({ email: EMAIL, code: wrong, cookieHeader: null })).resolves.toEqual({
        ok: false,
        reason: "invalid",
      });
    }

    await expect(service.verifyEmailCode({ email: EMAIL, code, cookieHeader: null })).resolves.toEqual({
      ok: false,
      reason: "too_many_attempts",
    });
    await expect(service.findEmailAccount(EMAIL)).resolves.toMatchObject({ state: "unverified" });

    // A resend issues a fresh code with a fresh attempt budget.
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    await expect(
      service.verifyEmailCode({ email: EMAIL, code: lastCode(), cookieHeader: null }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("rejects a code after it expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    await signUp();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const code = lastCode();

    vi.setSystemTime(new Date("2026-11-27T12:10:01Z"));

    await expect(service.verifyEmailCode({ email: EMAIL, code, cookieHeader: null })).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
    await expect(service.findEmailAccount(EMAIL)).resolves.toMatchObject({ state: "unverified" });
  });

  it("invalidates the previous code when a new one is sent", async () => {
    await signUp();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const first = lastCode();
    await service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" });
    const second = lastCode();

    expect(store.verification).toHaveLength(1);
    if (first !== second) {
      await expect(service.verifyEmailCode({ email: EMAIL, code: first, cookieHeader: null })).resolves.toEqual({
        ok: false,
        reason: "invalid",
      });
    }
  });

  it("propagates delivery failures and leaves no usable code behind", async () => {
    await signUp();
    const { EmailDeliveryNotConfiguredError } = await import("./email.js");
    sendMock.impl = async () => {
      throw new EmailDeliveryNotConfiguredError("No email provider configured");
    };

    await expect(service.sendEmailVerificationCode({ email: EMAIL, username: "newuser" })).rejects.toBeInstanceOf(
      EmailDeliveryNotConfiguredError,
    );
    expect(store.verification).toHaveLength(0);
    expect(service.describeEmailSendFailure(new EmailDeliveryNotConfiguredError("x"))).toMatchObject({
      status: 503,
      code: "email_not_configured",
    });
  });

  it("deletes an account whose first code could not be delivered", async () => {
    const created = await signUp();
    await service.deleteUnverifiedAccount(created.user.id);
    await expect(service.findEmailAccount(EMAIL)).resolves.toEqual({ state: "missing" });
  });

  it.each([
    ["GET", "/api/better-auth/verify-email?token=anything"],
    ["POST", "/api/better-auth/send-verification-email"],
    ["POST", "/api/better-auth/email-otp/send-verification-otp"],
    ["POST", "/api/better-auth/sign-in/email-otp"],
  ])("closes the %s %s endpoint", async (method, path) => {
    const instance = await auth();
    const response = await instance.handler(
      new Request(`http://localhost:3000${path}`, {
        method,
        headers: { "content-type": "application/json", origin: "http://localhost:3000" },
        body: method === "POST" ? JSON.stringify({ email: EMAIL, type: "email-verification" }) : undefined,
      }),
    );
    expect(response.status).toBe(404);
  });
});
