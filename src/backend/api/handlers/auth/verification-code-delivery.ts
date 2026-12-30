import type { VercelRequest } from "@/backend/api/lib/http";
import { getClientIp } from "@/backend/middleware/rate-limit.js";
import {
  reserveVerificationCodeSend,
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_CODE_TTL_SECONDS,
} from "@/backend/services/auth/email-verification-code.js";
import {
  describeEmailSendFailure,
  sendEmailVerificationCode,
} from "@/backend/services/auth/email-verification-service.js";

/** What the client needs to render the code-entry step. */
export type VerificationStepPayload = {
  email: string;
  code_length: number;
  expires_in_seconds: number;
  resend_after_seconds: number;
};

export function buildVerificationStep(
  email: string,
  resendAfterSeconds = VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS,
): VerificationStepPayload {
  return {
    email,
    code_length: VERIFICATION_CODE_LENGTH,
    expires_in_seconds: VERIFICATION_CODE_TTL_SECONDS,
    resend_after_seconds: resendAfterSeconds,
  };
}

export type DeliveryOutcome =
  | { status: "sent" }
  | { status: "cooldown"; retryAfterSeconds: number }
  | {
      status: "failed";
      httpStatus: number;
      code: "email_not_configured" | "email_send_failed";
      message: string;
    };

/** Applies the resend cooldown, then creates and emails a new code. */
export async function deliverVerificationCode(
  req: VercelRequest,
  account: { email: string; username: string },
): Promise<DeliveryOutcome> {
  const reservation = await reserveVerificationCodeSend(account.email, getClientIp(req));
  if (!reservation.allowed) {
    return { status: "cooldown", retryAfterSeconds: reservation.retryAfterSeconds };
  }

  try {
    await sendEmailVerificationCode(account);
    return { status: "sent" };
  } catch (error) {
    console.error("Verification code email failed:", error);
    const failure = describeEmailSendFailure(error);
    return {
      status: "failed",
      httpStatus: failure.status,
      code: failure.code,
      message: failure.message,
    };
  }
}
