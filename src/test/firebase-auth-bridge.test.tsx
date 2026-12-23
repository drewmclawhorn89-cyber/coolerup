import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { User as FirebaseUser } from "firebase/auth";
import type { FirebaseContextValue } from "@/lib/firebaseProvider";

const {
  mockSupabaseState,
  mockFirebaseCtx,
  mockFetchFirebaseUserProfile,
  mockSignInWithCoolerupOAuth,
  mockToastError,
  mockToastSuccess,
} = vi.hoisted(() => ({
  mockSupabaseState: {
    isMock: true,
    signOut: vi.fn(),
  },
  mockFirebaseCtx: {
    value: null as FirebaseContextValue | null,
  },
  mockFetchFirebaseUserProfile: vi.fn(),
  mockSignInWithCoolerupOAuth: vi.fn(),
  mockToastError: vi.fn(),
  mockToastSuccess: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}));

vi.mock("@/integrations/supabase/client", () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signOut: () => mockSupabaseState.signOut(),
      signInWithPassword: async () => ({ data: { user: null, session: null }, error: null }),
      signUp: async () => ({ data: { user: null, session: null }, error: null }),
      updateUser: async () => ({ data: { user: null }, error: null }),
    },
    rpc: async () => ({ data: null, error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    }),
  };
  Object.defineProperty(client, "__isMock", {
    get: () => mockSupabaseState.isMock,
    configurable: true,
  });
  return { supabase: client };
});

vi.mock("@/lib/firebaseProvider", () => ({
  useOptionalFirebase: () => mockFirebaseCtx.value,
}));

vi.mock("@/lib/firebaseData", () => ({
  fetchFirebaseUserProfile: (...args: unknown[]) => mockFetchFirebaseUserProfile(...args),
}));

vi.mock("@/lib/googleAuth", () => ({
  signInWithCoolerupOAuth: (...args: unknown[]) => mockSignInWithCoolerupOAuth(...args),
}));

vi.mock("@/components/KidsPinModal", () => ({
  KidsPinModal: () => null,
}));

import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { PhoneAuthDialog } from "@/components/PhoneAuthDialog";
import { LoginMethods } from "@/components/LoginMethods";
import { explainAuthError } from "@/lib/phone";

function makeFirebaseUser(overrides: Partial<FirebaseUser> = {}): FirebaseUser {
  return {
    uid: "fb_uid_123",
    email: "creator@example.com",
    emailVerified: true,
    displayName: "Cool Creator",
    photoURL: "https://example.com/avatar.png",
    phoneNumber: null,
    metadata: {
      creationTime: "2026-01-01T00:00:00.000Z",
      lastSignInTime: "2026-01-02T00:00:00.000Z",
    },
    ...overrides,
  } as unknown as FirebaseUser;
}

function AuthReader() {
  const auth = useAuth();
  return (
    <div>
      <span data-testid="ready">{String(auth.ready)}</span>
      <span data-testid="uid">{auth.user?.id ?? "none"}</span>
      <span data-testid="handle">{auth.handle ?? "none"}</span>
      <span data-testid="name">{auth.name ?? "none"}</span>
      <span data-testid="admin">{String(auth.isAdmin)}</span>
      <span data-testid="onboarding">{String(auth.onboarding.complete)}</span>
      <button type="button" onClick={() => void auth.signOut()}>
        Sign out
      </button>
    </div>
  );
}

describe("Firebase Auth session bridge and UI flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSupabaseState.isMock = true;
    mockSupabaseState.signOut.mockResolvedValue({ error: null });
    mockFetchFirebaseUserProfile.mockResolvedValue(null);
    mockSignInWithCoolerupOAuth.mockResolvedValue({ error: null });
    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: null,
      signInWithGoogle: vi.fn().mockResolvedValue(makeFirebaseUser()),
      signOut: vi.fn().mockResolvedValue(undefined),
    };
  });

  it("bridges a signed-in Firebase user into useAuth and clears Firebase on signOut", async () => {
    const fbUser = makeFirebaseUser({
      email: "drewmclawhorn89@gmail.com",
      emailVerified: true,
      displayName: "Drew",
    });
    const signOutSpy = vi.fn().mockResolvedValue(undefined);
    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: fbUser,
      signInWithGoogle: vi.fn().mockResolvedValue(fbUser),
      signOut: signOutSpy,
    };

    render(
      <AuthProvider>
        <AuthReader />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("uid").textContent).toBe("fb_uid_123");
      expect(screen.getByTestId("handle").textContent).toBe("drew");
      expect(screen.getByTestId("admin").textContent).toBe("true");
      expect(screen.getByTestId("onboarding").textContent).toBe("true");
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => {
      expect(signOutSpy).toHaveBeenCalledTimes(1);
    });
  });

  it("does not grant admin to non-admin unprivileged Firebase accounts", async () => {
    const fbUser = makeFirebaseUser({
      email: "viewer@example.com",
      emailVerified: true,
      displayName: "Regular Viewer",
    });
    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: fbUser,
      signInWithGoogle: vi.fn().mockResolvedValue(fbUser),
      signOut: vi.fn().mockResolvedValue(undefined),
    };

    render(
      <AuthProvider>
        <AuthReader />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("uid").textContent).toBe("fb_uid_123");
      expect(screen.getByTestId("admin").textContent).toBe("false");
    });
  });

  it("routes Continue with Google to Firebase Sign-In when Supabase is unconfigured", async () => {
    const signInWithGoogleSpy = vi.fn().mockResolvedValue(makeFirebaseUser());
    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: null,
      signInWithGoogle: signInWithGoogleSpy,
      signOut: vi.fn().mockResolvedValue(undefined),
    };

    render(
      <AuthProvider>
        <PhoneAuthDialog />
      </AuthProvider>,
    );

    const googleBtn = await screen.findByRole("button", { name: /Continue with Google/i });
    fireEvent.click(googleBtn);

    await waitFor(() => {
      expect(signInWithGoogleSpy).toHaveBeenCalledTimes(1);
    });
    expect(mockSignInWithCoolerupOAuth).not.toHaveBeenCalled();
  });

  it("translates Firebase popup errors into actionable messages", () => {
    expect(
      explainAuthError("Firebase: Error (auth/popup-blocked).", "fallback", "auth/popup-blocked"),
    ).toContain("pop-up");
    expect(
      explainAuthError(
        "Firebase: Error (auth/unauthorized-domain).",
        "fallback",
        "auth/unauthorized-domain",
      ),
    ).toContain("authorized for popup sign-in");
    expect(
      explainAuthError(
        "Firebase: Error (auth/popup-closed-by-user).",
        "fallback",
        "auth/popup-closed-by-user",
      ),
    ).toContain("closed before finishing");
  });

  it("renders Firebase Sync in LoginMethods when signed out and connected state when signed in", async () => {
    const signInWithGoogleSpy = vi.fn().mockResolvedValue(makeFirebaseUser());
    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: null,
      signInWithGoogle: signInWithGoogleSpy,
      signOut: vi.fn().mockResolvedValue(undefined),
    };

    const view = render(
      <AuthProvider>
        <LoginMethods />
      </AuthProvider>,
    );

    const connectBtn = await screen.findByRole("button", { name: /Connect Firebase/i });
    fireEvent.click(connectBtn);
    await waitFor(() => {
      expect(signInWithGoogleSpy).toHaveBeenCalledTimes(1);
    });

    mockFirebaseCtx.value = {
      authReady: true,
      firebaseUser: makeFirebaseUser({ email: "creator@example.com" }),
      signInWithGoogle: signInWithGoogleSpy,
      signOut: vi.fn().mockResolvedValue(undefined),
    };
    view.rerender(
      <AuthProvider>
        <LoginMethods />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Firebase (creator@example.com)")).toBeTruthy();
    });
  });
});
