import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const { mockGetUser, mockOnAuthStateChange } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockOnAuthStateChange: vi.fn(),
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

describe("email-only login visibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("shows only email sign-in in the auth dialog and hides phone, Apple, Google, and Microsoft", () => {
    render(<PhoneAuthDialog />);

    expect(screen.getByLabelText(/^Email$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();

    expect(screen.queryByRole("tab", { name: /Phone/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Continue with Apple/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Continue with Google/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Continue with Microsoft/i }),
    ).not.toBeInTheDocument();
  });

  it("shows only email in account Ways to log in", async () => {
    render(<LoginMethods />);

    expect(await screen.findByText("drew@example.com")).toBeInTheDocument();
    expect(screen.queryByText(/Phone/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^google$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^apple$/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Connect$/i })).not.toBeInTheDocument();
  });
});
