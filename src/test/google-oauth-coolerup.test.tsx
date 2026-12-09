import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockSupabaseSignInWithOAuth,
  mockSupabaseGetUser,
  mockSupabaseOnAuthStateChange,
  mockLovableSignInWithOAuth,
  mockToastError,
} = vi.hoisted(() => ({
  mockSupabaseSignInWithOAuth: vi.fn(),
  mockSupabaseGetUser: vi.fn(),
  mockSupabaseOnAuthStateChange: vi.fn(),
  mockLovableSignInWithOAuth: vi.fn(),
  mockToastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: vi.fn(),
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockSupabaseSignInWithOAuth(...args),
      getUser: (...args: unknown[]) => mockSupabaseGetUser(...args),
      onAuthStateChange: (...args: unknown[]) => mockSupabaseOnAuthStateChange(...args),
    },
  },
}));

vi.mock("@/integrations/lovable/index", () => ({
  lovable: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockLovableSignInWithOAuth(...args),
    },
  },
}));

vi.mock("@/integrations/lovable", () => ({
  lovable: {
    auth: {
      signInWithOAuth: (...args: unknown[]) => mockLovableSignInWithOAuth(...args),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  OPEN_AUTH_EVENT: "loop-open-auth",
  useAuth: () => ({
    user: null,
    ready: true,
    handle: null,
    name: null,
    avatar: null,
    profile: null,
    isAdmin: false,
    onboarding: {
      ready: false,
      complete: false,
      needsOnboarding: false,
      isNewUser: false,
      username: null,
      birthday: null,
    },
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@/lib/firebase", () => ({
  clearFirebaseRecaptcha: vi.fn(),
  confirmFirebasePhoneCode: vi.fn(),
  sendFirebasePhoneCode: vi.fn(),
}));

vi.mock("@/components/KidsPinModal", () => ({
  KidsPinModal: () => null,
}));

vi.mock("@/components/EmailAuthForm", () => ({
  EmailAuthForm: () => null,
}));

import { PhoneAuthDialog } from "@/components/PhoneAuthDialog";
import { LoginMethods } from "@/components/LoginMethods";
import { signInWithCoolerupGoogle } from "@/lib/googleAuth";

describe("Coolerup Google OAuth Sign-In", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSupabaseSignInWithOAuth.mockResolvedValue({
      data: {
        provider: "google",
        url: "https://ojpwnulpmqfmjwqaplwe.supabase.co/auth/v1/authorize?provider=google",
      },
      error: null,
    });
    mockLovableSignInWithOAuth.mockResolvedValue({ redirected: true });
    mockSupabaseGetUser.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          email: "drew@example.com",
          identities: [{ provider: "email" }],
        },
      },
    });
    mockSupabaseOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it('shows "Continue with Google" and routes directly through Supabase Google OAuth instead of Lovable', async () => {
    render(<PhoneAuthDialog />);

    const googleButton = await screen.findByRole("button", { name: /Continue with Google/i });
    expect(googleButton).toHaveTextContent("Continue with Google");

    fireEvent.click(googleButton);

    await waitFor(() => {
      expect(mockSupabaseSignInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
        },
      });
    });

    expect(mockLovableSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("keeps Apple and Microsoft sign-in working without interfering with Google OAuth", async () => {
    render(<PhoneAuthDialog />);

    const appleButton = await screen.findByRole("button", { name: /Continue with Apple/i });
    fireEvent.click(appleButton);

    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("apple", {
        redirect_uri: window.location.origin,
      });
    });
    expect(mockSupabaseSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("connects Google directly through Supabase Auth in LoginMethods so existing email accounts link cleanly", async () => {
    render(<LoginMethods />);

    const connectButtons = await screen.findAllByRole("button", { name: /^Connect$/i });
    // First row is Google, second row is Apple.
    fireEvent.click(connectButtons[0]!);

    await waitFor(() => {
      expect(mockSupabaseSignInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: {
          redirectTo: window.location.origin,
        },
      });
    });
    expect(mockLovableSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("navigates the top window to Supabase Google OAuth when running inside an embedded frame", async () => {
    const assignTop = vi.fn();
    const originalTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      configurable: true,
      value: { location: { assign: assignTop } },
    });

    try {
      const authUrl = "https://ojpwnulpmqfmjwqaplwe.supabase.co/auth/v1/authorize?provider=google";
      mockSupabaseSignInWithOAuth.mockResolvedValueOnce({
        data: { provider: "google", url: authUrl },
        error: null,
      });

      const res = await signInWithCoolerupGoogle("https://coolerloop.app");
      expect(res.error).toBeNull();
      expect(mockSupabaseSignInWithOAuth).toHaveBeenCalledWith({
        provider: "google",
        options: {
          redirectTo: "https://coolerloop.app",
          skipBrowserRedirect: true,
        },
      });
      expect(assignTop).toHaveBeenCalledWith(authUrl);
    } finally {
      if (originalTop) {
        Object.defineProperty(window, "top", originalTop);
      }
    }
  });

  it("falls back to the Lovable broker when Supabase Google is missing its OAuth secret", async () => {
    // This is the production failure: the Supabase project has no Google client
    // secret, so /auth/v1/authorize returns
    // `{"code":400,"error_code":"validation_failed","msg":"Unsupported provider: missing OAuth secret"}`.
    mockSupabaseSignInWithOAuth.mockResolvedValueOnce({
      data: { provider: "google", url: null },
      error: new Error("Unsupported provider: missing OAuth secret"),
    });

    render(<PhoneAuthDialog />);
    const googleButton = await screen.findByRole("button", { name: /Continue with Google/i });
    fireEvent.click(googleButton);

    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("google", {
        redirect_uri: window.location.origin,
      });
    });
    // The visitor must not see a dead end when the broker can still sign them in.
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("surfaces a friendly error toast when both Supabase and the broker fail", async () => {
    mockSupabaseSignInWithOAuth.mockResolvedValueOnce({
      data: { provider: "google", url: null },
      error: new Error("Unsupported provider: missing OAuth secret"),
    });
    mockLovableSignInWithOAuth.mockResolvedValueOnce({
      error: new Error("Unsupported provider: provider is not enabled"),
    });

    render(<PhoneAuthDialog />);
    const googleButton = await screen.findByRole("button", { name: /Continue with Google/i });
    fireEvent.click(googleButton);

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        "Google sign-in isn't enabled for this app yet. Use phone or email instead.",
      );
    });
  });
});
