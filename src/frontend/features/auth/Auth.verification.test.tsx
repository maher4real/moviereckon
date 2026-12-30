import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  signUp: vi.fn(),
  signIn: vi.fn(),
  verifyEmailCode: vi.fn(),
  resendVerificationCode: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => mocks.navigate,
}));
vi.mock("@/frontend/features/auth/useAuth", () => ({
  useAuth: () => ({
    user: null,
    isLoading: false,
    isAuthenticating: false,
    signUp: mocks.signUp,
    signIn: mocks.signIn,
    verifyEmailCode: mocks.verifyEmailCode,
    resendVerificationCode: mocks.resendVerificationCode,
    signInWithGoogle: vi.fn(),
    signInWithGoogleOneTap: vi.fn(),
    triggerAuthTransition: vi.fn(),
  }),
}));
vi.mock("@/frontend/features/auth/TurnstileCaptcha", () => ({
  default: ({ onTokenChange, action }: { onTokenChange: (token: string) => void; action: string }) => (
    <button type="button" onClick={() => onTokenChange(`captcha-${action}`)}>
      solve {action} captcha
    </button>
  ),
}));
vi.mock("@/frontend/components/BrandLogo", () => ({ default: () => <div>logo</div> }));
vi.mock("./useAuthShowcase", () => ({
  useAuthShowcase: () => ({ showcaseSlides: [], ambientArt: undefined, setAmbientSlide: vi.fn() }),
}));
vi.mock("./useGoogleSignIn", () => ({
  useGoogleSignIn: () => ({
    googleButtonRef: { current: null },
    isGoogleIdentityReady: false,
    isGoogleSubmitting: false,
    googlePromptError: "",
    setGooglePromptError: vi.fn(),
    handleGoogleSignIn: vi.fn(),
  }),
}));
vi.mock("./useSignupAvailability", () => ({
  useSignupAvailability: () => ({
    signupAvailability: null,
    isCheckingSignupAvailability: false,
    debouncedSignupEmail: "",
    debouncedSignupUsername: "",
    isCurrentEmailAvailability: false,
    isCurrentUsernameAvailability: false,
    availabilityErrors: {},
  }),
}));
vi.mock("./AuthParts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./AuthParts")>()),
  AuthAmbientBackdrop: () => null,
  AuthShowcasePanel: () => null,
  AuthTrendingRail: () => null,
}));
vi.mock("@/frontend/lib/startupSound", () => ({
  primeStartupSoundFromGesture: vi.fn(async () => undefined),
  queueStartupSound: vi.fn(),
  warmStartupSound: vi.fn(),
}));

import Auth from "./Auth";

const verification = {
  email: "new.user@example.test",
  code_length: 6,
  expires_in_seconds: 600,
  resend_after_seconds: 60,
};

function renderAuth() {
  return render(
    <MemoryRouter initialEntries={["/auth"]}>
      <Auth />
    </MemoryRouter>,
  );
}

describe("Auth email code verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    mocks.verifyEmailCode.mockResolvedValue({ error: null, code: null });
  });

  it("moves a new signup to the code step and verifies into onboarding", async () => {
    mocks.signUp.mockResolvedValue({ error: null, requiresEmailVerification: true, verification });
    renderAuth();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Sign Up" }));
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "newuser" } });
    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: verification.email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Correct-Horse-42" } });
    fireEvent.click(screen.getByRole("button", { name: "solve signup captcha" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Account/ }));

    expect(await screen.findByText("Check your email")).toBeInTheDocument();
    expect(mocks.signUp).toHaveBeenCalledWith(
      verification.email,
      "Correct-Horse-42",
      "newuser",
      "captcha-signup",
    );
    expect(screen.queryByText(/verification link/i)).not.toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Verification code"), { target: { value: "482913" } });

    await waitFor(() => expect(mocks.verifyEmailCode).toHaveBeenCalledWith(verification.email, "482913"));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/welcome"));
  });

  it("stays on the code step after a wrong code", async () => {
    mocks.signUp.mockResolvedValue({ error: null, requiresEmailVerification: true, verification });
    mocks.verifyEmailCode.mockResolvedValue({
      error: new Error("That code is incorrect. Check the email and try again."),
      code: "code_invalid",
    });
    renderAuth();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Sign Up" }));
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "newuser" } });
    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: verification.email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Correct-Horse-42" } });
    fireEvent.click(screen.getByRole("button", { name: "solve signup captcha" }));
    fireEvent.click(screen.getByRole("button", { name: /Create Account/ }));
    fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "000000" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("That code is incorrect");
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByText("Check your email")).toBeInTheDocument();
  });

  it("sends an unverified sign-in to the code step, then home", async () => {
    mocks.signIn.mockResolvedValue({
      error: new Error("Verify your email to sign in."),
      code: "email_not_verified",
      verification,
    });
    renderAuth();

    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: verification.email } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Correct-Horse-42" } });
    fireEvent.click(screen.getByRole("button", { name: "solve login captcha" }));
    fireEvent.click(screen.getByRole("button", { name: /Sign In/ }));

    fireEvent.change(await screen.findByLabelText("Verification code"), { target: { value: "135790" } });

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/home"));
  });
});
