import { getBetterAuthInstance } from "@/backend/api/better-auth.js";
import {
  EmailDeliveryFailedError,
  EmailDeliveryNotConfiguredError,
  sendVerificationCodeEmail,
} from "./email.js";
import { VERIFICATION_CODE_TTL_SECONDS } from "./email-verification-code.js";

/** Identifier the email-otp plugin stores codes under. */
export function emailVerificationIdentifier(email: string): string {
  return `email-verification-otp-${email.toLowerCase()}`;
}

export type EmailAccount =
  | { state: "missing" }
  | { state: "verified" | "unverified"; userId: string; username: string };

export async function findEmailAccount(email: string): Promise<EmailAccount> {
  const auth = await getBetterAuthInstance();
  const context = await auth.$context;
  const found = await context.internalAdapter.findUserByEmail(email.toLowerCase());
  if (!found?.user) return { state: "missing" };

  const username =
    typeof found.user.name === "string" && found.user.name.length > 0
      ? found.user.name
      : email.split("@")[0] || "there";

  return {
    state: found.user.emailVerified ? "verified" : "unverified",
    userId: found.user.id,
    username,
  };
}

/**
 * Creates a fresh code (replacing any earlier one, so its attempt counter
 * resets) and emails it. Delivery errors propagate to the caller.
 */
export async function sendEmailVerificationCode(input: {
  email: string;
  username: string;
}): Promise<void> {
  const email = input.email.toLowerCase();
  const auth = await getBetterAuthInstance();
  const context = await auth.$context;

  await context.internalAdapter.deleteVerificationByIdentifier(
    emailVerificationIdentifier(email),
  );
  const code = await auth.api.createVerificationOTP({
    body: { email, type: "email-verification" },
  });

  try {
    await sendVerificationCodeEmail({
      toEmail: email,
      username: input.username,
      code,
      expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_SECONDS / 60),
    });
  } catch (error) {
    // An undelivered code must not stay usable.
    await context.internalAdapter
      .deleteVerificationByIdentifier(emailVerificationIdentifier(email))
      .catch(() => undefined);
    throw error;
  }
}

/** Removes an account whose first code could not be delivered. */
export async function deleteUnverifiedAccount(userId: string): Promise<void> {
  const auth = await getBetterAuthInstance();
  const context = await auth.$context;
  await context.internalAdapter.deleteUser(userId);
}

export type VerifyCodeResult =
  | {
      ok: true;
      setCookies: string[];
      user: Record<string, unknown> | null;
    }
  | {
      ok: false;
      reason: "expired" | "invalid" | "too_many_attempts" | "not_found";
    };

function readErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const candidate = error as { body?: { code?: unknown }; code?: unknown };
  if (typeof candidate.body?.code === "string") return candidate.body.code;
  if (typeof candidate.code === "string") return candidate.code;
  return "";
}

/** Checks a code with Better Auth; on success the user is verified and signed in. */
export async function verifyEmailCode(input: {
  email: string;
  code: string;
  cookieHeader: string | null;
}): Promise<VerifyCodeResult> {
  const auth = await getBetterAuthInstance();
  const headers = new Headers();
  if (input.cookieHeader) headers.set("cookie", input.cookieHeader);

  try {
    const result = await auth.api.verifyEmailOTP({
      body: { email: input.email.toLowerCase(), otp: input.code },
      headers,
      returnHeaders: true,
    });
    const responseHeaders = result.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies =
      typeof responseHeaders?.getSetCookie === "function"
        ? responseHeaders.getSetCookie()
        : responseHeaders?.get("set-cookie")
          ? [responseHeaders.get("set-cookie") as string]
          : [];
    const user =
      result.response && typeof result.response === "object" && "user" in result.response
        ? (result.response.user as Record<string, unknown>)
        : null;
    return { ok: true, setCookies, user };
  } catch (error) {
    const code = readErrorCode(error);
    if (code === "OTP_EXPIRED") return { ok: false, reason: "expired" };
    if (code === "TOO_MANY_ATTEMPTS") return { ok: false, reason: "too_many_attempts" };
    if (code === "INVALID_OTP") return { ok: false, reason: "invalid" };
    if (code === "USER_NOT_FOUND") return { ok: false, reason: "not_found" };
    throw error;
  }
}

/** Maps a delivery failure to the status and message shown to the user. */
export function describeEmailSendFailure(error: unknown): {
  status: number;
  code: "email_not_configured" | "email_send_failed";
  message: string;
} {
  if (error instanceof EmailDeliveryNotConfiguredError) {
    return {
      status: 503,
      code: "email_not_configured",
      message:
        "Email delivery is not set up on this server, so we couldn't send your verification code. Please contact support.",
    };
  }

  return {
    status: error instanceof EmailDeliveryFailedError ? 502 : 500,
    code: "email_send_failed",
    message: "We couldn't send your verification code. Please try again in a moment.",
  };
}
