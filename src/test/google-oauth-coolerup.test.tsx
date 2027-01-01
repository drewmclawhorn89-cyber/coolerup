import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const {
  mockSupabaseSignInWithOAuth,
  mockSupabaseGetUser,
  mockSupabaseOnAuthStateChange,
  mockLovableSignInWithOAuth,
  mockFirebaseGoogleSignIn,
  mockToastError,
} = vi.hoisted(() => ({
  mockSupabaseSignInWithOAuth: vi.fn(),
  mockSupabaseGetUser: vi.fn(),
  mockSupabaseOnAuthStateChange: vi.fn(),
  mockLovableSignInWithOAuth: vi.fn(),
  mockFirebaseGoogleSignIn: vi.fn(),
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


vi.mock("@/lib/firebaseGoogleAuth", () => ({
  signInWithFirebaseGoogle: (...args: unknown[]) => mockFirebaseGoogleSignIn(...args),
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
    mockFirebaseGoogleSignIn.mockResolvedValue({ error: new Error("Firebase unavailable") });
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

  it("starts managed Google sign-in from the sign-in dialog", async () => {
    render(<PhoneAuthDialog />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("google", {
        redirect_uri: window.location.origin,
      });
    });
    expect(mockSupabaseSignInWithOAuth).not.toHaveBeenCalled();
  });


  it("uses Firebase Google sign-in when it creates the Coolerup session", async () => {
    mockFirebaseGoogleSignIn.mockResolvedValueOnce({ error: null });
    render(<PhoneAuthDialog />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(mockFirebaseGoogleSignIn).toHaveBeenCalledTimes(1);
    });
    expect(mockLovableSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("does not open managed Google sign-in after a Firebase popup cancellation", async () => {
    mockFirebaseGoogleSignIn.mockResolvedValueOnce({
      error: Object.assign(new Error("Popup closed"), { code: "auth/popup-closed-by-user" }),
    });
    render(<PhoneAuthDialog />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(mockFirebaseGoogleSignIn).toHaveBeenCalledTimes(1);
    });
    expect(mockLovableSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("keeps Apple sign-in unchanged", async () => {
    render(<PhoneAuthDialog />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Apple/i }));
    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("apple", {
        redirect_uri: window.location.origin,
      });
    });
  });

  it("uses managed Google sign-in from account login methods", async () => {
    render(<LoginMethods />);
    const buttons = await screen.findAllByRole("button", { name: /^Connect$/i });
    const google = buttons[0];
    if (!google) throw new Error("Missing Google account action");
    fireEvent.click(google);
    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("google", {
        redirect_uri: window.location.origin,
      });
    });
    expect(mockSupabaseSignInWithOAuth).not.toHaveBeenCalled();
  });

  it("lets the managed helper handle embedded previews without top navigation", async () => {
    const assignTop = vi.fn();
    const originalTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      configurable: true,
      value: { location: { assign: assignTop } },
    });
    try {
      const result = await signInWithCoolerupGoogle("https://coolerup.lovable.app");
      expect(result.error).toBeNull();
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("google", {
        redirect_uri: "https://coolerup.lovable.app",
      });
      expect(assignTop).not.toHaveBeenCalled();
      expect(mockSupabaseSignInWithOAuth).not.toHaveBeenCalled();
    } finally {
      if (originalTop) Object.defineProperty(window, "top", originalTop);
    }
  });

  it("returns errors thrown by the managed helper", async () => {
    mockLovableSignInWithOAuth.mockRejectedValueOnce(new Error("Network unavailable"));
    const result = await signInWithCoolerupGoogle("https://coolerup.lovable.app");
    expect(result.error?.message).toBe("Network unavailable");
  });

  it("shows a friendly error if the provider is unavailable", async () => {
    mockLovableSignInWithOAuth.mockResolvedValueOnce({
      error: new Error("Unsupported provider: provider is not enabled"),
    });
    render(<PhoneAuthDialog />);
    fireEvent.click(await screen.findByRole("button", { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        "Google sign-in isn't enabled for this app yet. Use phone or email instead.",
        { duration: 8000 },
      );
    });
  });
});
