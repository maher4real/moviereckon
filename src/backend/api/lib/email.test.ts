import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
  verify: vi.fn(),
  sendMail: vi.fn(),
  createTransport: vi.fn(),
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: transport.createTransport,
  },
}));

const MAIL_ENV = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_FROM_EMAIL",
  "SMTP_FROM_NAME",
  "SMTP_SECURE",
  "SMTP_REPLY_TO_EMAIL",
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
];

async function loadEmail() {
  vi.resetModules();
  return import("./email");
}

describe("mailer configuration", () => {
  beforeEach(() => {
    for (const name of MAIL_ENV) vi.stubEnv(name, "");
    transport.verify.mockResolvedValue(true);
    transport.sendMail.mockResolvedValue({ messageId: "m1" });
    transport.createTransport.mockReturnValue({ verify: transport.verify, sendMail: transport.sendMail });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("fails with a configuration error when no provider is set", async () => {
    const email = await loadEmail();

    await expect(
      email.sendVerificationCodeEmail({ toEmail: "a@example.test", username: "a", code: "123456", expiresInMinutes: 10 }),
    ).rejects.toBeInstanceOf(email.EmailDeliveryNotConfiguredError);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });

  it("uses Resend's SMTP relay when only RESEND_API_KEY is configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "noreply@mail.example.test");
    const email = await loadEmail();

    expect(email.getMailerConfig()).toMatchObject({
      host: "smtp.resend.com",
      port: 465,
      secure: true,
      user: "resend",
      pass: "re_test_key",
      from: "MovieReckon <noreply@mail.example.test>",
    });
  });

  it("requires a sender address alongside RESEND_API_KEY", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const email = await loadEmail();
    expect(() => email.getMailerConfig()).toThrow(email.EmailDeliveryNotConfiguredError);
  });

  it("prefers explicit SMTP settings over Resend", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.mailersend.net");
    vi.stubEnv("SMTP_PORT", "587");
    vi.stubEnv("SMTP_USER", "user");
    vi.stubEnv("SMTP_PASS", "pass");
    vi.stubEnv("SMTP_FROM_EMAIL", "noreply@example.test");
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    const email = await loadEmail();

    expect(email.getMailerConfig()).toMatchObject({ host: "smtp.mailersend.net", port: 587, user: "user" });
  });

  it("sends the code in the subject and body, with no verification link", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "noreply@mail.example.test");
    const email = await loadEmail();

    await email.sendVerificationCodeEmail({
      toEmail: "a@example.test",
      username: "<alice>",
      code: "042917",
      expiresInMinutes: 10,
    });

    const message = transport.sendMail.mock.calls[0][0];
    expect(message.to).toBe("a@example.test");
    expect(message.subject).toContain("042917");
    expect(message.text).toContain("042917");
    expect(message.text).toContain("10 minutes");
    expect(message.html).toContain("042917");
    expect(message.html).toContain("&lt;alice&gt;");
    expect(message.html).not.toMatch(/<a\s/i);
    expect(message.text).not.toMatch(/https?:\/\//);
  });

  it("surfaces SMTP rejections as delivery errors", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "noreply@mail.example.test");
    transport.sendMail.mockRejectedValue(new Error("550 sender not verified"));
    const email = await loadEmail();

    await expect(
      email.sendVerificationCodeEmail({ toEmail: "a@example.test", username: "a", code: "123456", expiresInMinutes: 10 }),
    ).rejects.toBeInstanceOf(email.EmailDeliveryFailedError);
  });

  it("surfaces a failed SMTP login as a delivery error", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_bad_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "noreply@mail.example.test");
    transport.verify.mockRejectedValue(new Error("535 auth failed"));
    const email = await loadEmail();

    await expect(
      email.sendVerificationCodeEmail({ toEmail: "a@example.test", username: "a", code: "123456", expiresInMinutes: 10 }),
    ).rejects.toBeInstanceOf(email.EmailDeliveryFailedError);
    expect(transport.sendMail).not.toHaveBeenCalled();
  });
});
