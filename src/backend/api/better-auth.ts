import type { NextApiRequest, NextApiResponse } from "next";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { toNodeHandler } from "better-auth/node";
import { emailOTP } from "better-auth/plugins/email-otp";
import { connectToDatabase } from "@/backend/database/mongodb.js";
import {
  sendPasswordResetEmail as sendPasswordResetTemplate,
  sendVerificationCodeEmail,
} from "@/backend/services/auth/email.js";
import { getConfiguredAuthBaseURL } from "@/backend/services/auth/auth-base-url.js";
import {
  generateVerificationCode,
  VERIFICATION_CODE_LENGTH,
  VERIFICATION_CODE_MAX_ATTEMPTS,
  VERIFICATION_CODE_TTL_SECONDS,
} from "@/backend/services/auth/email-verification-code.js";

type BetterAuthNodeRequest = Parameters<ReturnType<typeof toNodeHandler>>[0];
type BetterAuthNodeResponse = Parameters<ReturnType<typeof toNodeHandler>>[1];

let authInstancePromise: ReturnType<typeof createBetterAuthInstance> | null = null;

function parseCommaSeparatedList(value: string | undefined): string[] {
  if (!value) return [];

  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function getBaseURL() {
  return getConfiguredAuthBaseURL();
}

function getGoogleProviderConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  if (!clientId || !clientSecret) {
    return null;
  }

  const googleProvider = {
    clientId,
    clientSecret,
  };

  const redirectURI = process.env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
  if (redirectURI && redirectURI.length > 0) {
    return {
      ...googleProvider,
      redirectURI,
    };
  }

  return googleProvider;
}

/**
 * Better Auth endpoints the app does not expose over HTTP. The link-based
 * email verification routes are replaced by the 6-digit code flow, and the
 * email-otp plugin's public send/sign-in/reset routes are closed because the
 * app's own /api/auth router sends codes (with cooldowns and real delivery
 * errors). Server-side `auth.api.*` calls are not affected by this list.
 */
export const DISABLED_BETTER_AUTH_PATHS = [
  "/send-verification-email",
  "/verify-email",
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/sign-in/email-otp",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];

function usernameForEmail(email: string): string {
  return email.split("@")[0] || "there";
}

/**
 * Options for Better Auth's email-otp plugin: 6-digit codes that expire after
 * 10 minutes, allow 5 wrong guesses, and are stored hashed.
 */
export function buildEmailOtpOptions() {
  return {
    otpLength: VERIFICATION_CODE_LENGTH,
    expiresIn: VERIFICATION_CODE_TTL_SECONDS,
    allowedAttempts: VERIFICATION_CODE_MAX_ATTEMPTS,
    storeOTP: "hashed" as const,
    resendStrategy: "rotate" as const,
    generateOTP: () => generateVerificationCode(),
    sendVerificationOnSignUp: false,
    overrideDefaultEmailVerification: false,
    disableSignUp: true,
    // Only reachable through server-side calls; the HTTP send route is
    // disabled. The app router sends codes itself so failures reach the user.
    sendVerificationOTP: async ({ email, otp, type }: {
      email: string;
      otp: string;
      type: "sign-in" | "email-verification" | "forget-password" | "change-email";
    }) => {
      if (type !== "email-verification") {
        throw new Error(`Email OTP type "${type}" is not enabled`);
      }
      await sendVerificationCodeEmail({
        toEmail: email,
        username: usernameForEmail(email),
        code: otp,
        expiresInMinutes: Math.round(VERIFICATION_CODE_TTL_SECONDS / 60),
      });
    },
  };
}

async function createBetterAuthInstance() {
  const { db } = await connectToDatabase();
  const googleProvider = getGoogleProviderConfig();
  const trustedOrigins = parseCommaSeparatedList(
    process.env.BETTER_AUTH_TRUSTED_ORIGINS || process.env.CORS_ORIGIN,
  );

  return betterAuth({
        database: mongodbAdapter(db, {
          usePlural: true,
        }),
        user: {
          fields: {
            name: "username",
            image: "avatar_url",
            emailVerified: "email_verified",
            createdAt: "created_at",
            updatedAt: "updated_at",
          },
          additionalFields: {
            role: {
              type: "string",
              required: false,
              input: false,
              defaultValue: "user",
            },
          },
        },
        basePath: "/api/better-auth",
        baseURL: getBaseURL(),
        secret: process.env.BETTER_AUTH_SECRET || process.env.JWT_SECRET,
        appName: "MovieReckon",
        ...(trustedOrigins.length > 0 ? { trustedOrigins } : {}),
        disabledPaths: DISABLED_BETTER_AUTH_PATHS,
        emailAndPassword: {
          enabled: true,
          // Email/password accounts cannot sign in until a code proves the
          // address. Sign-up therefore creates no session either.
          requireEmailVerification: true,
          autoSignIn: true,
          sendResetPassword: async ({ user, url }) => {
            const username =
              typeof user.name === "string" && user.name.length > 0
                ? user.name
                : user.email.split("@")[0] || "there";
            await sendPasswordResetTemplate({
              toEmail: user.email,
              username,
              resetUrl: url,
            });
          },
        },
        emailVerification: {
          // No verification links: codes are sent by the app router.
          sendOnSignUp: false,
          sendOnSignIn: false,
          // A correct code signs the user in.
          autoSignInAfterVerification: true,
        },
        plugins: [emailOTP(buildEmailOtpOptions())],
        ...(googleProvider ? { socialProviders: { google: googleProvider } } : {}),
  });
}

export async function getBetterAuthInstance() {
  if (!authInstancePromise) {
    authInstancePromise = createBetterAuthInstance();
  }

  return authInstancePromise;
}

export async function getBetterAuthNodeHandler() {
  const auth = await getBetterAuthInstance();
  return toNodeHandler(auth);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const nodeHandler = await getBetterAuthNodeHandler();
  return nodeHandler(
    req as BetterAuthNodeRequest,
    res as BetterAuthNodeResponse,
  );
}
