import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateVerificationCode,
  normalizeVerificationCode,
  reserveVerificationCodeSend,
  VERIFICATION_CODE_MAX_SENDS_PER_HOUR,
  VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
} from "./email-verification-code";

describe("generateVerificationCode", () => {
  it("returns exactly 6 numeric digits", () => {
    for (let index = 0; index < 200; index += 1) {
      expect(generateVerificationCode()).toMatch(/^\d{6}$/);
    }
  });

  it("is not predictable across calls", () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateVerificationCode()));
    // 500 draws from a million values: collisions are possible but rare.
    expect(codes.size).toBeGreaterThan(490);
  });

  it("uses every digit position", () => {
    const seenPerPosition = Array.from({ length: 6 }, () => new Set<string>());
    for (let index = 0; index < 2000; index += 1) {
      generateVerificationCode()
        .split("")
        .forEach((digit, position) => seenPerPosition[position].add(digit));
    }
    for (const digits of seenPerPosition) expect(digits.size).toBe(10);
  });
});

describe("normalizeVerificationCode", () => {
  it.each([
    ["123456", "123456"],
    [" 123 456 ", "123456"],
    ["123-456", "123456"],
    ["000042", "000042"],
  ])("accepts %j", (input, expected) => {
    expect(normalizeVerificationCode(input)).toBe(expected);
  });

  it.each([["12345"], ["1234567"], ["12a456"], [""], [123456], [null]])("rejects %j", (input) => {
    expect(normalizeVerificationCode(input)).toBeNull();
  });
});

describe("reserveVerificationCodeSend", () => {
  let email: string;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    // Unique per test: the local limiter is process-wide.
    email = `user-${Math.random().toString(36).slice(2)}@example.test`;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows the first send and refuses an immediate resend until the cooldown passes", async () => {
    await expect(reserveVerificationCodeSend(email, "10.0.0.1")).resolves.toEqual({ allowed: true });

    const blocked = await reserveVerificationCodeSend(email, "10.0.0.1");
    expect(blocked).toEqual({
      allowed: false,
      retryAfterSeconds: VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
    });

    vi.setSystemTime(new Date("2026-11-27T12:00:30Z"));
    const halfway = await reserveVerificationCodeSend(email, "10.0.0.1");
    expect(halfway.allowed).toBe(false);
    if (!halfway.allowed) expect(halfway.retryAfterSeconds).toBeLessThanOrEqual(30);

    vi.setSystemTime(new Date("2026-11-27T12:01:01Z"));
    await expect(reserveVerificationCodeSend(email, "10.0.0.1")).resolves.toEqual({ allowed: true });
  });

  it("applies the cooldown per address regardless of case", async () => {
    await reserveVerificationCodeSend(email, "10.0.0.1");
    const blocked = await reserveVerificationCodeSend(email.toUpperCase(), "10.0.0.2");
    expect(blocked.allowed).toBe(false);
  });

  it("does not let one address's cooldown block another", async () => {
    await reserveVerificationCodeSend(email, "10.0.0.1");
    await expect(reserveVerificationCodeSend(`other-${email}`, "10.0.0.1")).resolves.toEqual({
      allowed: true,
    });
  });

  it("caps sends per address per hour even after each cooldown", async () => {
    const start = new Date("2026-11-27T12:00:00Z").getTime();
    for (let send = 0; send < VERIFICATION_CODE_MAX_SENDS_PER_HOUR; send += 1) {
      vi.setSystemTime(new Date(start + send * 61_000));
      await expect(reserveVerificationCodeSend(email, "10.0.0.1")).resolves.toEqual({ allowed: true });
    }

    vi.setSystemTime(new Date(start + VERIFICATION_CODE_MAX_SENDS_PER_HOUR * 61_000));
    const capped = await reserveVerificationCodeSend(email, "10.0.0.1");
    expect(capped.allowed).toBe(false);
    if (!capped.allowed) expect(capped.retryAfterSeconds).toBeGreaterThan(VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS);
  });
});
