import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EmailCodeStep, { type EmailCodeStepProps } from "./EmailCodeStep";

function renderStep(overrides: Partial<EmailCodeStepProps> = {}) {
  const props: EmailCodeStepProps = {
    email: "new.user@example.test",
    codeLength: 6,
    expiresInSeconds: 600,
    resendAfterSeconds: 60,
    onVerify: vi.fn(async () => ({ error: null, code: null })),
    onResend: vi.fn(async () => ({ error: null, retryAfterSeconds: 60 })),
    onBack: vi.fn(),
    ...overrides,
  };
  render(<EmailCodeStep {...props} />);
  return props;
}

function codeInput() {
  return screen.getByLabelText("Verification code") as HTMLInputElement;
}

describe("EmailCodeStep", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells the user where the code went and that it expires, with no link wording", () => {
    renderStep();

    expect(screen.getByText("Check your email")).toBeInTheDocument();
    expect(screen.getByText("new.user@example.test")).toBeInTheDocument();
    expect(screen.getByText(/expires in 10 minutes/i)).toBeInTheDocument();
    expect(screen.queryByText(/link/i)).not.toBeInTheDocument();
    expect(codeInput()).toHaveAttribute("autocomplete", "one-time-code");
    expect(codeInput()).toHaveAttribute("inputmode", "numeric");
  });

  it("keeps only digits and submits once all 6 are entered", async () => {
    const props = renderStep();

    fireEvent.change(codeInput(), { target: { value: "12a3" } });
    expect(codeInput().value).toBe("123");
    expect(screen.getByRole("button", { name: "Verify email" })).toBeDisabled();
    expect(props.onVerify).not.toHaveBeenCalled();

    fireEvent.change(codeInput(), { target: { value: "123 456" } });

    await waitFor(() => expect(props.onVerify).toHaveBeenCalledWith("123456"));
    expect(props.onVerify).toHaveBeenCalledTimes(1);
  });

  it("shows the server's error for a wrong code and keeps the entry", async () => {
    renderStep({
      onVerify: vi.fn(async () => ({
        error: new Error("That code is incorrect. Check the email and try again."),
        code: "code_invalid" as const,
      })),
    });

    fireEvent.change(codeInput(), { target: { value: "000000" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("That code is incorrect");
    expect(codeInput().value).toBe("000000");
  });

  it("clears the entry when the code is burned by too many attempts", async () => {
    renderStep({
      onVerify: vi.fn(async () => ({
        error: new Error("Too many incorrect attempts. Request a new code."),
        code: "too_many_attempts" as const,
      })),
    });

    fireEvent.change(codeInput(), { target: { value: "999999" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many incorrect attempts");
    expect(codeInput().value).toBe("");
  });

  it("disables resend during the cooldown, then allows it and restarts the countdown", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const props = renderStep({ resendAfterSeconds: 60 });

    const resend = screen.getByRole("button", { name: /Resend code in 60s/ });
    expect(resend).toBeDisabled();
    fireEvent.click(resend);
    expect(props.onResend).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByRole("button", { name: /Resend code in 30s/ })).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    const ready = screen.getByRole("button", { name: "Resend code" });
    expect(ready).toBeEnabled();

    await act(async () => {
      fireEvent.click(ready);
    });

    expect(props.onResend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("We sent a new code to new.user@example.test.");
    expect(screen.getByRole("button", { name: /Resend code in 60s/ })).toBeDisabled();
  });

  it("uses the server's retry time when a resend is refused", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    renderStep({
      resendAfterSeconds: 0,
      onResend: vi.fn(async () => ({
        error: new Error("Please wait 42 seconds before requesting another code."),
        retryAfterSeconds: 42,
      })),
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Resend code" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Please wait 42 seconds");
    expect(screen.getByRole("button", { name: /Resend code in 42s/ })).toBeDisabled();
  });

  it("lets the user go back to change the email", () => {
    const props = renderStep();
    fireEvent.click(screen.getByRole("button", { name: /Use a different email/ }));
    expect(props.onBack).toHaveBeenCalled();
  });
});
