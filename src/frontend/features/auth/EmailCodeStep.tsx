import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, LoaderCircle, MailCheck } from "lucide-react";
import { Button } from "@/frontend/components/ui/button";
import { Input } from "@/frontend/components/ui/input";
import { Label } from "@/frontend/components/ui/label";
import type { VerifyCodeErrorCode } from "@/frontend/lib/mongodbClient";
import { FieldError } from "./AuthParts";

export type EmailCodeStepProps = {
  email: string;
  codeLength: number;
  expiresInSeconds: number;
  /** Seconds until the first resend is allowed. */
  resendAfterSeconds: number;
  onVerify: (code: string) => Promise<{ error: Error | null; code: VerifyCodeErrorCode }>;
  onResend: () => Promise<{ error: Error | null; retryAfterSeconds: number | null }>;
  onBack: () => void;
};

const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;

function useCountdown(initialSeconds: number) {
  const [deadline, setDeadline] = useState(() => Date.now() + initialSeconds * 1000);
  const [remaining, setRemaining] = useState(Math.max(0, Math.ceil(initialSeconds)));

  useEffect(() => {
    const tick = () => {
      setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  const restart = useCallback((seconds: number) => {
    setDeadline(Date.now() + seconds * 1000);
    setRemaining(Math.max(0, Math.ceil(seconds)));
  }, []);

  return { remaining, restart };
}

/** Signup/sign-in step where the user types the code emailed to them. */
export default function EmailCodeStep({
  email,
  codeLength,
  expiresInSeconds,
  resendAfterSeconds,
  onVerify,
  onResend,
  onBack,
}: EmailCodeStepProps) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const { remaining: resendIn, restart: restartCooldown } = useCountdown(resendAfterSeconds);
  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const expiresInMinutes = Math.max(1, Math.round(expiresInSeconds / 60));

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(
    async (value: string) => {
      if (submittingRef.current) return;
      if (value.length !== codeLength) {
        setError(`Enter the ${codeLength}-digit code from your email.`);
        return;
      }

      submittingRef.current = true;
      setIsVerifying(true);
      setError("");
      setNotice("");
      try {
        const result = await onVerify(value);
        if (result.error) {
          setError(result.error.message);
          if (result.code === "code_expired" || result.code === "too_many_attempts") {
            setCode("");
          }
          inputRef.current?.focus();
        }
      } finally {
        submittingRef.current = false;
        setIsVerifying(false);
      }
    },
    [codeLength, onVerify],
  );

  const handleChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, codeLength);
    setCode(digits);
    if (error) setError("");
    if (digits.length === codeLength) {
      void submit(digits);
    }
  };

  const handleResend = async () => {
    if (resendIn > 0 || isResending) return;
    setIsResending(true);
    setError("");
    setNotice("");
    try {
      const result = await onResend();
      restartCooldown(result.retryAfterSeconds ?? DEFAULT_RESEND_COOLDOWN_SECONDS);
      if (result.error) {
        setError(result.error.message);
      } else {
        setCode("");
        setNotice(`We sent a new code to ${email}.`);
        inputRef.current?.focus();
      }
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="email-code-step">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <MailCheck className="h-4 w-4" />
        </span>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-foreground">Check your email</h2>
          <p className="text-sm text-muted-foreground">
            We sent a {codeLength}-digit code to <span className="font-semibold text-foreground">{email}</span>.
            It expires in {expiresInMinutes} minutes.
          </p>
        </div>
      </div>

      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(code);
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="email-verification-code" className="text-xs font-semibold tracking-wide text-foreground/75">
            Verification code
          </Label>
          <Input
            id="email-verification-code"
            ref={inputRef}
            value={code}
            onChange={(event) => handleChange(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern={`\\d{${codeLength}}`}
            maxLength={codeLength}
            placeholder={"•".repeat(codeLength)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "email-verification-code-error" : undefined}
            className="h-14 rounded-xl border-white/15 bg-background/60 text-center font-mono text-2xl tracking-[0.5em]"
            disabled={isVerifying}
          />
          {error ? (
            <div id="email-verification-code-error" role="alert">
              <FieldError>{error}</FieldError>
            </div>
          ) : notice ? (
            <p className="text-xs text-muted-foreground" role="status">{notice}</p>
          ) : null}
        </div>

        <Button
          type="submit"
          className="brand-primary-button h-12 w-full rounded-xl text-base font-semibold"
          disabled={isVerifying || code.length !== codeLength}
        >
          {isVerifying ? (
            <span className="inline-flex items-center gap-2">
              <LoaderCircle className="h-4 w-4 animate-spin" />
              Verifying...
            </span>
          ) : (
            "Verify email"
          )}
        </Button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Use a different email
        </button>
        <button
          type="button"
          onClick={handleResend}
          disabled={resendIn > 0 || isResending}
          className="font-semibold text-primary transition-colors hover:text-primary/80 disabled:cursor-not-allowed disabled:text-muted-foreground"
        >
          {isResending ? "Sending..." : resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
        </button>
      </div>
    </div>
  );
}
