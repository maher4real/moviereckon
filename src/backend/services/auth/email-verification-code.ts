import { randomInt } from "crypto";
import { consumeRateLimit } from "@/backend/middleware/rate-limit.js";

/** Digits in an email verification code. */
export const VERIFICATION_CODE_LENGTH = 6;
/** How long a code stays valid. */
export const VERIFICATION_CODE_TTL_SECONDS = 10 * 60;
/** Wrong guesses allowed before the code is burned and a new one is needed. */
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;
/** Minimum gap between two codes sent to the same address. */
export const VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS = 60;
/** Codes one address can receive per hour, signup and resends included. */
export const VERIFICATION_CODE_MAX_SENDS_PER_HOUR = 5;
/** Codes one client IP can request per hour. */
export const VERIFICATION_CODE_MAX_SENDS_PER_IP_PER_HOUR = 20;

const HOUR_MS = 60 * 60 * 1000;
const CODE_PATTERN = new RegExp(`^\\d{${VERIFICATION_CODE_LENGTH}}$`);

/** Uniformly random, zero-padded numeric code from a CSPRNG. */
export function generateVerificationCode(): string {
  return randomInt(0, 10 ** VERIFICATION_CODE_LENGTH)
    .toString()
    .padStart(VERIFICATION_CODE_LENGTH, "0");
}

/** Strips spaces and dashes users paste in, then checks the shape. */
export function normalizeVerificationCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const compact = value.replace(/[\s-]/g, "");
  return CODE_PATTERN.test(compact) ? compact : null;
}

export type VerificationCodeSendDecision =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Consumes one send from the cooldown and hourly budgets for this address and
 * IP. Call it before every code email, including the one sent at signup, so
 * an immediate resend is refused for VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS.
 */
export async function reserveVerificationCodeSend(
  email: string,
  clientIp: string,
): Promise<VerificationCodeSendDecision> {
  const normalizedEmail = email.trim().toLowerCase() || "missing";
  const [cooldown, perEmail, perIp] = await Promise.all([
    consumeRateLimit(
      `auth:verification-code:cooldown:${normalizedEmail}`,
      1,
      VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS * 1000,
    ),
    consumeRateLimit(
      `auth:verification-code:email:${normalizedEmail}`,
      VERIFICATION_CODE_MAX_SENDS_PER_HOUR,
      HOUR_MS,
    ),
    consumeRateLimit(
      `auth:verification-code:ip:${clientIp}`,
      VERIFICATION_CODE_MAX_SENDS_PER_IP_PER_HOUR,
      HOUR_MS,
    ),
  ]);

  if (cooldown.allowed && perEmail.allowed && perIp.allowed) {
    return { allowed: true };
  }

  return {
    allowed: false,
    retryAfterSeconds: Math.max(
      1,
      cooldown.allowed ? 0 : cooldown.retryAfterSeconds,
      perEmail.allowed ? 0 : perEmail.retryAfterSeconds,
      perIp.allowed ? 0 : perIp.retryAfterSeconds,
    ),
  };
}
