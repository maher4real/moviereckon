import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy } from "./proxy";

describe("nonce CSP", () => {
  it("allows HTTPS media and only the configured watch player frames", () => {
    const policy = buildContentSecurityPolicy("media-nonce", false);
    expect(policy).toContain("connect-src 'self' https: blob:;");
    expect(policy).toContain("media-src 'self' https: blob:;");
    expect(policy).toContain("worker-src 'self' blob:;");
    expect(policy).toContain("script-src 'self' 'nonce-media-nonce' 'strict-dynamic' https://challenges.cloudflare.com;");
    expect(policy).toMatch(/frame-src [^;]*https:\/\/vaplayer\.ru [^;]*https:\/\/vidsrc2\.ru;/);
    expect(policy).toContain("frame-ancestors 'none';");
    expect(policy).not.toContain("frame-src https:;");
    expect(policy).not.toContain("'unsafe-eval'");
  });
  it("requires nonce and removes unsafe inline scripts in production", () => {
    const policy = buildContentSecurityPolicy("nonce-one", false);
    expect(policy).toContain("script-src 'self' 'nonce-nonce-one' 'strict-dynamic'");
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("https://challenges.cloudflare.com");
  });

  it("allows React debugging eval only in development", () => {
    expect(buildContentSecurityPolicy("nonce-two", true)).toContain("'unsafe-eval'");
    expect(buildContentSecurityPolicy("nonce-two", true)).not.toBe(
      buildContentSecurityPolicy("nonce-one", true),
    );
  });
});
