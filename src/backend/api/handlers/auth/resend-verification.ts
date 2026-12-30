/**
 * POST /api/auth/resend-verification
 * Sends a new 6-digit email verification code, at most once per cooldown.
 */
import type { VercelRequest, VercelResponse } from "@/backend/api/lib/http";
import { sanitizeEmailAddress } from "@/backend/api/lib/input.js";
import { getClientIp } from "@/backend/middleware/rate-limit.js";
import { reserveVerificationCodeSend } from "@/backend/services/auth/email-verification-code.js";
import { findEmailAccount } from "@/backend/services/auth/email-verification-service.js";
import { buildVerificationStep, deliverVerificationCode } from "./verification-code-delivery.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_MESSAGE =
  "If that account still needs verification, we sent a new 6-digit code.";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const email = sanitizeEmailAddress(req.body?.email);
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: "Please provide a valid email address" });
    }

    const account = await findEmailAccount(email);
    if (account.state === "verified") {
      return res.status(200).json({
        message: "This email is already verified. You can sign in now.",
        already_verified: true,
      });
    }

    if (account.state === "missing") {
      // Send nothing, but spend the cooldown like a real send would.
      await reserveVerificationCodeSend(email, getClientIp(req));
      return res.status(200).json({
        message: GENERIC_MESSAGE,
        verification: buildVerificationStep(email),
      });
    }

    const outcome = await deliverVerificationCode(req, {
      email,
      username: account.username,
    });

    if (outcome.status === "cooldown") {
      res.setHeader("Retry-After", String(outcome.retryAfterSeconds));
      return res.status(429).json({
        error: `Please wait ${outcome.retryAfterSeconds} seconds before requesting another code.`,
        code: "resend_cooldown",
        retry_after_seconds: outcome.retryAfterSeconds,
      });
    }

    if (outcome.status === "failed") {
      return res.status(outcome.httpStatus).json({
        error: outcome.message,
        code: outcome.code,
      });
    }

    return res.status(200).json({
      message: `We sent a new 6-digit code to ${email}.`,
      verification: buildVerificationStep(email),
    });
  } catch (error) {
    console.error("Resend verification code error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}
