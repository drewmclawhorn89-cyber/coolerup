import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCredentialFromResult,
  mockSetCustomParameters,
  mockSignInWithPopup,
  mockSignOut,
  mockSupabaseSignInWithIdToken,
} = vi.hoisted(() => ({
  mockCredentialFromResult: vi.fn(),
  mockSetCustomParameters: vi.fn(),
  mockSignInWithPopup: vi.fn(),
  mockSignOut: vi.fn(),
  mockSupabaseSignInWithIdToken: vi.fn(),
}));

vi.mock("firebase/auth", () => ({
  GoogleAuthProvider: class MockGoogleAuthProvider {
    static credentialFromResult = mockCredentialFromResult;
    setCustomParameters = mockSetCustomParameters;
  },
  signInWithPopup: mockSignInWithPopup,
  signOut: mockSignOut,
}));

vi.mock("@/lib/firebase", () => ({ auth: { name: "firebase-auth" } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithIdToken: mockSupabaseSignInWithIdToken,
    },
  },
}));

import { signInWithFirebaseGoogle } from "@/lib/firebaseGoogleAuth";

describe("Firebase Google to Coolerup sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSignInWithPopup.mockResolvedValue({ user: { uid: "firebase-user" } });
    mockCredentialFromResult.mockReturnValue({
      idToken: "google-id-token",
      accessToken: "google-access-token",
    });
    mockSupabaseSignInWithIdToken.mockResolvedValue({
      data: { session: { access_token: "cloud-session" }, user: { id: "cloud-user" } },
      error: null,
    });
    mockSignOut.mockResolvedValue(undefined);
  });

  it("uses Google's Firebase credential to create the Coolerup Cloud session", async () => {
    const result = await signInWithFirebaseGoogle();

    expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);
    expect(mockSetCustomParameters).toHaveBeenCalledWith({ prompt: "select_account" });
    expect(mockSupabaseSignInWithIdToken).toHaveBeenCalledWith({
      provider: "google",
      token: "google-id-token",
      access_token: "google-access-token",
    });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(result.error).toBeNull();
  });

  it("does not leave a Firebase-only session when Google returns no identity token", async () => {
    mockCredentialFromResult.mockReturnValue({ accessToken: "google-access-token" });

    const result = await signInWithFirebaseGoogle();

    expect(mockSupabaseSignInWithIdToken).not.toHaveBeenCalled();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(result.error?.message).toContain("identity token");
  });

  it("signs out the Firebase-only session when the Cloud handoff fails", async () => {
    mockSupabaseSignInWithIdToken.mockResolvedValue({
      data: { session: null, user: null },
      error: new Error("Google client is not allowed"),
    });

    const result = await signInWithFirebaseGoogle();

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(result.error?.message).toBe("Google client is not allowed");
  });

  it("returns a popup cancellation without contacting Coolerup", async () => {
    const cancelled = Object.assign(new Error("The popup was closed"), {
      code: "auth/popup-closed-by-user",
    });
    mockSignInWithPopup.mockRejectedValue(cancelled);

    const result = await signInWithFirebaseGoogle();

    expect(mockSupabaseSignInWithIdToken).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(result.error).toBe(cancelled);
  });
});
