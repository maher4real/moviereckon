import nodemailer, { type Transporter } from "nodemailer";

type SendEmailInput = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

type VerificationCodeEmailInput = {
  toEmail: string;
  username: string;
  code: string;
  expiresInMinutes: number;
};

type PasswordResetEmailInput = {
  toEmail: string;
  username: string;
  resetUrl: string;
};

type MailerConfig = {
  host: string;
  port: number;
  secure: boolean;
  requireTls: boolean;
  user: string;
  pass: string;
  fromEmail: string;
  from: string;
  replyTo: string | null;
};

/**
 * Thrown when no mail provider is configured. Callers surface this as a real
 * error instead of pretending an email was sent.
 */
export class EmailDeliveryNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryNotConfiguredError";
  }
}

/** Thrown when the configured mail provider rejects or fails to deliver. */
export class EmailDeliveryFailedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "EmailDeliveryFailedError";
  }
}

const RESEND_SMTP_HOST = "smtp.resend.com";
const RESEND_SMTP_PORT = 465;
const RESEND_SMTP_USER = "resend";

let cachedTransporter: Transporter | null = null;
let cachedConfigKey: string | null = null;
let cachedVerifyPromise: Promise<void> | null = null;

function getTrimmedEnv(name: string): string {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

function isGmailHost(host: string): boolean {
  return host.trim().toLowerCase() === "smtp.gmail.com";
}

function isMailerSendHost(host: string): boolean {
  return host.trim().toLowerCase() === "smtp.mailersend.net";
}

function getResendMailerConfig(): MailerConfig | null {
  const apiKey = getTrimmedEnv("RESEND_API_KEY");
  if (!apiKey) return null;

  const fromEmail = getTrimmedEnv("RESEND_FROM_EMAIL") || getTrimmedEnv("SMTP_FROM_EMAIL");
  if (!fromEmail) {
    throw new EmailDeliveryNotConfiguredError(
      "RESEND_API_KEY is set but RESEND_FROM_EMAIL is missing",
    );
  }

  const fromName = getTrimmedEnv("SMTP_FROM_NAME") || "MovieReckon";
  return {
    host: RESEND_SMTP_HOST,
    port: RESEND_SMTP_PORT,
    secure: true,
    requireTls: false,
    user: RESEND_SMTP_USER,
    pass: apiKey,
    fromEmail,
    from: `${fromName} <${fromEmail}>`,
    replyTo: getTrimmedEnv("SMTP_REPLY_TO_EMAIL") || null,
  };
}

/**
 * Resolves the mail transport. Explicit SMTP_* settings win; otherwise a
 * RESEND_API_KEY is used through Resend's SMTP relay. With neither, sending
 * fails with EmailDeliveryNotConfiguredError.
 */
export function getMailerConfig(): MailerConfig {
  const host = getTrimmedEnv("SMTP_HOST");
  if (!host) {
    const resendConfig = getResendMailerConfig();
    if (resendConfig) return resendConfig;
    throw new EmailDeliveryNotConfiguredError(
      "No email provider configured: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM_EMAIL, or RESEND_API_KEY and RESEND_FROM_EMAIL",
    );
  }

  const port = Number.parseInt(getTrimmedEnv("SMTP_PORT") || "587", 10);
  const user = getTrimmedEnv("SMTP_USER");
  const rawPass = getTrimmedEnv("SMTP_PASS");
  const configuredFromEmail = getTrimmedEnv("SMTP_FROM_EMAIL");
  const fromName = getTrimmedEnv("SMTP_FROM_NAME") || "MovieReckon";
  const replyTo = getTrimmedEnv("SMTP_REPLY_TO_EMAIL") || null;
  const gmail = isGmailHost(host);
  const mailerSend = isMailerSendHost(host);
  const pass = gmail ? rawPass.replace(/\s+/g, "") : rawPass;
  const fromEmail = gmail ? user : configuredFromEmail;
  const secure = port === 465 ? true : (port === 587 || (mailerSend && port === 2525)) ? false : getTrimmedEnv("SMTP_SECURE") === "true";
  const requireTls = !secure && (port === 587 || (mailerSend && port === 2525));

  if (!Number.isFinite(port) || port <= 0 || !user || !pass || !fromEmail) {
    throw new EmailDeliveryNotConfiguredError(
      "SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM_EMAIL must be configured",
    );
  }

  return {
    host,
    port,
    secure,
    requireTls,
    user,
    pass,
    fromEmail,
    from: `${fromName} <${fromEmail}>`,
    replyTo,
  };
}

function getTransporter(): Transporter {
  const config = getMailerConfig();
  const configKey = JSON.stringify(config);

  if (!cachedTransporter || cachedConfigKey !== configKey) {
    cachedTransporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: config.requireTls,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
      auth: {
        user: config.user,
        pass: config.pass,
      },
      tls: {
        servername: config.host,
      },
    });
    cachedConfigKey = configKey;
    cachedVerifyPromise = null;
  }

  return cachedTransporter;
}

async function ensureTransporterReady() {
  const transporter = getTransporter();
  const config = getMailerConfig();
  const configKey = JSON.stringify(config);

  if (!cachedVerifyPromise || cachedConfigKey !== configKey) {
    cachedVerifyPromise = transporter.verify().then(() => undefined);
  }

  return cachedVerifyPromise;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderEmailShell(title: string, body: string, actionLabel: string, actionUrl: string): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#09090b;font-family:Arial,sans-serif;color:#f4f4f5;">
    <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <div style="border:1px solid rgba(255,255,255,0.1);border-radius:24px;background:#111114;padding:32px;">
        <div style="font-size:28px;font-weight:700;letter-spacing:0.02em;margin-bottom:12px;color:#ffffff;">
          MovieReckon
        </div>
        <h1 style="font-size:24px;line-height:1.3;margin:0 0 16px;color:#ffffff;">${title}</h1>
        <div style="font-size:15px;line-height:1.7;color:#d4d4d8;margin-bottom:24px;">
          ${body}
        </div>
        <a href="${actionUrl}" style="display:inline-block;padding:14px 20px;border-radius:14px;background:linear-gradient(90deg,#dc2626,#f97316);color:#ffffff;text-decoration:none;font-weight:700;">
          ${actionLabel}
        </a>
        <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#a1a1aa;word-break:break-word;">
          If the button does not work, copy and paste this URL into your browser:<br />
          <a href="${actionUrl}" style="color:#fda4af;">${actionUrl}</a>
        </p>
      </div>
    </div>
  </body>
</html>`;
}

function renderVerificationCodeEmail(input: VerificationCodeEmailInput) {
  const safeUsername = escapeHtml(input.username || "there");
  const safeCode = escapeHtml(input.code);
  const minutes = input.expiresInMinutes;

  return {
    subject: `${input.code} is your MovieReckon verification code`,
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#09090b;font-family:Arial,sans-serif;color:#f4f4f5;">
    <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <div style="border:1px solid rgba(255,255,255,0.1);border-radius:24px;background:#111114;padding:32px;">
        <div style="font-size:28px;font-weight:700;letter-spacing:0.02em;margin-bottom:12px;color:#ffffff;">
          MovieReckon
        </div>
        <h1 style="font-size:24px;line-height:1.3;margin:0 0 16px;color:#ffffff;">Your verification code</h1>
        <div style="font-size:15px;line-height:1.7;color:#d4d4d8;margin-bottom:24px;">
          <p style="margin:0 0 12px;">Hi ${safeUsername},</p>
          <p style="margin:0;">Enter this code in MovieReckon to verify your email address.</p>
        </div>
        <div style="font-size:36px;font-weight:700;letter-spacing:0.4em;color:#ffffff;background:#1c1c21;border-radius:16px;padding:18px 0;text-align:center;font-family:'Courier New',monospace;">
          ${safeCode}
        </div>
        <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#a1a1aa;">
          This code expires in ${minutes} minutes. If you did not create a MovieReckon account, you can ignore this email.
        </p>
      </div>
    </div>
  </body>
</html>`,
    text: [
      `Hi ${input.username || "there"},`,
      "",
      "Your MovieReckon verification code is:",
      "",
      input.code,
      "",
      `This code expires in ${minutes} minutes.`,
      "If you did not create a MovieReckon account, you can ignore this email.",
    ].join("\n"),
  };
}

function renderPasswordResetEmail(input: PasswordResetEmailInput) {
  const safeUsername = escapeHtml(input.username || "there");
  const body = `
    <p style="margin:0 0 12px;">Hi ${safeUsername},</p>
    <p style="margin:0 0 12px;">We received a request to reset your MovieReckon password.</p>
    <p style="margin:0;">This link expires in 1 hour. If you did not request a password reset, you can ignore this email.</p>
  `;

  return {
    subject: "Reset your MovieReckon password",
    html: renderEmailShell("Reset your password", body, "Reset password", input.resetUrl),
    text: [
      `Hi ${input.username || "there"},`,
      "",
      "We received a request to reset your MovieReckon password.",
      input.resetUrl,
      "",
      "This link expires in 1 hour.",
      "If you did not request a password reset, you can ignore this email.",
    ].join("\n"),
  };
}

async function sendEmail(input: SendEmailInput): Promise<void> {
  const transporter = getTransporter();
  const config = getMailerConfig();

  try {
    await ensureTransporterReady();
  } catch (error) {
    cachedVerifyPromise = null;
    throw new EmailDeliveryFailedError(
      `Could not connect to the mail server (${config.host}). Check the SMTP or Resend credentials.`,
      { cause: error },
    );
  }

  try {
    await transporter.sendMail({
      from: config.from,
      to: input.to,
      replyTo: config.replyTo || undefined,
      subject: input.subject,
      html: input.html,
      text: input.text,
    });
  } catch (error) {
    const providerHint = isMailerSendHost(config.host)
      ? " Verify that SMTP_FROM_EMAIL uses a verified sender domain for MailerSend."
      : "";
    const message = `SMTP delivery failed.${providerHint}`;
    throw new EmailDeliveryFailedError(message, { cause: error });
  }
}

export async function sendVerificationCodeEmail(input: VerificationCodeEmailInput): Promise<void> {
  const rendered = renderVerificationCodeEmail(input);
  await sendEmail({
    to: input.toEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });
}

export { renderVerificationCodeEmail };

export async function sendPasswordResetEmail(input: PasswordResetEmailInput): Promise<void> {
  const rendered = renderPasswordResetEmail(input);
  await sendEmail({
    to: input.toEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });
}
