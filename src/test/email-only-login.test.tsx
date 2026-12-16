import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockGetUser, mockOnAuthStateChange, mockLovableSignInWithOAuth } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
  mockLovableSignInWithOAuth: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
      onAuthStateChange: (...args: unknown[]) => mockOnAuthStateChange(...args),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      updateUser: vi.fn(),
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

import { PhoneAuthDialog } from "@/components/PhoneAuthDialog";
import { LoginMethods } from "@/components/LoginMethods";

describe("all login methods visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLovableSignInWithOAuth.mockResolvedValue({ redirected: true });
    mockGetUser.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          email: "drew@example.com",
          identities: [{ provider: "email" }],
        },
      },
    });
    mockOnAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it("shows Phone, Email, Google, Apple, and Microsoft sign-in options in the auth dialog", async () => {
    render(<PhoneAuthDialog />);

    expect(screen.getByRole("tab", { name: /Phone/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Email/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Phone number/i)).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /Continue with Google/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue with Apple/i })).toBeInTheDocument();
    const microsoft = screen.getByRole("button", { name: /Continue with Microsoft/i });
    expect(microsoft).toBeInTheDocument();

    fireEvent.click(microsoft);
    await waitFor(() => {
      expect(mockLovableSignInWithOAuth).toHaveBeenCalledWith("microsoft", {
        redirect_uri: window.location.origin,
      });
    });
  });

  it("shows Phone, Email, Google, Apple, and Microsoft in account Ways to log in", async () => {
    render(<LoginMethods />);

    expect(await screen.findByText("drew@example.com")).toBeInTheDocument();
    expect(screen.getByText(/^Phone$/i)).toBeInTheDocument();
    expect(screen.getByText(/^Google$/i)).toBeInTheDocument();
    expect(screen.getByText(/^Apple$/i)).toBeInTheDocument();
    expect(screen.getByText(/^Microsoft$/i)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Connect$/i })).toHaveLength(3);
  });
});
