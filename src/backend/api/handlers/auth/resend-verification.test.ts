import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findEmailAccount: vi.fn(),
  sendEmailVerificationCode: vi.fn(),
}));

vi.mock("@/backend/services/auth/email-verification-service.js", () => ({
  findEmailAccount: mocks.findEmailAccount,
  sendEmailVerificationCode: mocks.sendEmailVerificationCode,
  describeEmailSendFailure: vi.fn(() => ({
    status: 502,
    code: "email_send_failed",
    message: "We couldn't send your verification code. Please try again in a moment.",
  })),
}));

import handler from "./resend-verification";
import { createMockResponse } from "@/test/mockResponse";

function request(email: string, ip = "10.1.1.1") {
  return {
    method: "POST",
    headers: { "x-forwarded-for": ip, host: "example.test" },
    socket: { remoteAddress: ip },
    body: { email },
  };
}

function uniqueEmail() {
  return `resend-${Math.random().toString(36).slice(2)}@example.test`;
}

describe("POST /api/auth/resend-verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    mocks.findEmailAccount.mockResolvedValue({ state: "unverified", userId: "u1", username: "alice" });
    mocks.sendEmailVerificationCode.mockResolvedValue(undefined);
  });

  it("sends a new code, then enforces the resend cooldown", async () => {
    const email = uniqueEmail();

    const first = createMockResponse() as any;
    await handler(request(email) as never, first as never);
    expect(first.statusCode).toBe(200);
    expect(first.body.verification).toMatchObject({ email, resend_after_seconds: 60 });
    expect(mocks.sendEmailVerificationCode).toHaveBeenCalledTimes(1);

    const second = createMockResponse() as any;
    await handler(request(email) as never, second as never);
    expect(second.statusCode).toBe(429);
    expect(second.body).toMatchObject({ code: "resend_cooldown" });
    expect(second.body.retry_after_seconds).toBeGreaterThan(0);
    expect(second.body.retry_after_seconds).toBeLessThanOrEqual(60);
    expect(second.headers.get("Retry-After")).toBe(String(second.body.retry_after_seconds));
    expect(mocks.sendEmailVerificationCode).toHaveBeenCalledTimes(1);
  });

  it("allows a resend once the cooldown has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    const email = uniqueEmail();

    await handler(request(email) as never, createMockResponse() as never);
    vi.setSystemTime(new Date("2026-11-27T12:01:05Z"));
    const later = createMockResponse() as any;
    await handler(request(email) as never, later as never);

    expect(later.statusCode).toBe(200);
    expect(mocks.sendEmailVerificationCode).toHaveBeenCalledTimes(2);
  });

  it("reports a real error when the email cannot be sent", async () => {
    mocks.sendEmailVerificationCode.mockRejectedValue(new Error("SMTP down"));
    const res = createMockResponse() as any;

    await handler(request(uniqueEmail()) as never, res as never);

    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({
      code: "email_send_failed",
      error: "We couldn't send your verification code. Please try again in a moment.",
    });
  });

  it("sends nothing for an unknown address but answers the same way", async () => {
    mocks.findEmailAccount.mockResolvedValue({ state: "missing" });
    const res = createMockResponse() as any;

    await handler(request(uniqueEmail()) as never, res as never);

    expect(res.statusCode).toBe(200);
    expect(mocks.sendEmailVerificationCode).not.toHaveBeenCalled();
  });

  it("tells an already verified user to sign in", async () => {
    mocks.findEmailAccount.mockResolvedValue({ state: "verified", userId: "u1", username: "alice" });
    const res = createMockResponse() as any;

    await handler(request(uniqueEmail()) as never, res as never);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ already_verified: true });
    expect(mocks.sendEmailVerificationCode).not.toHaveBeenCalled();
  });

  it("rejects a malformed address", async () => {
    const res = createMockResponse() as any;
    await handler(request("not-an-email") as never, res as never);
    expect(res.statusCode).toBe(400);
  });
});
