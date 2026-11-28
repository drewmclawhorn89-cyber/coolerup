import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  fetchConnectedAccounts: vi.fn(),
  saveHandleAccount: vi.fn(),
  removeConnectedAccount: vi.fn(),
  linkOAuthProvider: vi.fn(),
  onAuthStateChange: vi.fn(() => ({
    data: { subscription: { unsubscribe: vi.fn() } },
  })),
  updateUser: vi.fn(async () => ({ error: null })),
  verifyOtp: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      email: "coolerup47@gmail.com",
      phone: null,
      identities: [{ provider: "google", identity_data: { email: "coolerup47@gmail.com" } }],
    },
    signIn: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: mocks.onAuthStateChange,
      updateUser: mocks.updateUser,
      verifyOtp: mocks.verifyOtp,
    },
  },
}));

vi.mock("@/lib/connectedAccounts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/connectedAccounts")>();
  return {
    ...actual,
    fetchConnectedAccounts: mocks.fetchConnectedAccounts,
    saveHandleAccount: mocks.saveHandleAccount,
    removeConnectedAccount: mocks.removeConnectedAccount,
    linkOAuthProvider: mocks.linkOAuthProvider,
  };
});

import { ConnectedAccounts } from "@/components/ConnectedAccounts";
import { LAST_LOGIN_METHOD_MESSAGE, wouldLockOut } from "@/lib/connectedAccounts";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchConnectedAccounts.mockResolvedValue([
    { provider: "google", identifier: "coolerup47@gmail.com", connectedAt: null },
    { provider: "tiktok", identifier: "@coolerup", connectedAt: null },
  ]);
  mocks.saveHandleAccount.mockResolvedValue({ ok: true });
  mocks.removeConnectedAccount.mockResolvedValue({ ok: true });
  mocks.linkOAuthProvider.mockResolvedValue({ ok: true });
});

describe("Settings > Connected Accounts", () => {
  it("shows the title and subtitle", async () => {
    render(<ConnectedAccounts />);
    expect(screen.getByText("Connected Accounts")).toBeTruthy();
    expect(
      screen.getByText("Connect your accounts to log in faster and find friends"),
    ).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("connected-row-google")).toBeTruthy());
  });

  it("renders all eight providers in order", async () => {
    render(<ConnectedAccounts />);
    await waitFor(() => expect(screen.getByTestId("connected-row-google")).toBeTruthy());
    const order = [
      "google",
      "apple",
      "facebook",
      "instagram",
      "tiktok",
      "x",
      "email",
      "phone",
    ];
    const ids = order.map((id) => screen.getByTestId(`connected-row-${id}`));
    for (let i = 1; i < ids.length; i += 1) {
      expect(
        ids[i - 1]!.compareDocumentPosition(ids[i]!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("shows Connected for linked accounts and Connect for the rest", async () => {
    render(<ConnectedAccounts />);
    await waitFor(() =>
      expect(screen.getByTestId("connected-row-google").textContent).toContain("Connected"),
    );
    expect(screen.getByTestId("connected-row-google").textContent).toContain(
      "coolerup47@gmail.com",
    );
    expect(screen.getByTestId("connected-row-tiktok").textContent).toContain("@coolerup");
    expect(screen.getByTestId("connected-row-apple").textContent).toContain("Connect");
    expect(screen.getByTestId("connected-row-apple").textContent).not.toContain("Connected");
  });

  it("expands a connected row to show Disconnect and the linked message", async () => {
    render(<ConnectedAccounts />);
    await waitFor(() => expect(screen.getByTestId("connected-row-google")).toBeTruthy());
    fireEvent.click(screen.getByTestId("connected-row-google").querySelector("button")!);
    const panel = await screen.findByTestId("connected-panel-google");
    expect(panel.textContent).toContain("This account is linked to your Coolerup account");
    expect(panel.textContent).toContain("Disconnect");
  });

  it("opens the handle dialog when connecting Facebook-style handle providers", async () => {
    render(<ConnectedAccounts />);
    await waitFor(() => expect(screen.getByTestId("connected-row-instagram")).toBeTruthy());
    const connect = screen
      .getByTestId("connected-row-instagram")
      .querySelector('[role="button"]') as HTMLElement;
    fireEvent.click(connect);
    expect(await screen.findByLabelText("Connect Instagram")).toBeTruthy();
  });

  it("refuses to disconnect the last login method", async () => {
    mocks.fetchConnectedAccounts.mockResolvedValue([
      { provider: "google", identifier: "coolerup47@gmail.com", connectedAt: null },
    ]);
    render(<ConnectedAccounts />);
    await waitFor(() => expect(screen.getByTestId("connected-row-google")).toBeTruthy());
    fireEvent.click(screen.getByTestId("connected-row-google").querySelector("button")!);
    const panel = await screen.findByTestId("connected-panel-google");
    fireEvent.click(screen.getByText("Disconnect"));
    await waitFor(() => expect(mocks.removeConnectedAccount).not.toHaveBeenCalled());
  });
});

describe("wouldLockOut", () => {
  it("blocks removing the only login method", () => {
    expect(
      wouldLockOut([{ provider: "google", identifier: null, connectedAt: null }], "google"),
    ).toBe(true);
  });

  it("allows removing one of several login methods", () => {
    expect(
      wouldLockOut(
        [
          { provider: "google", identifier: null, connectedAt: null },
          { provider: "email", identifier: "a@b.com", connectedAt: null },
        ],
        "google",
      ),
    ).toBe(false);
  });

  it("never blocks removing a find-friends-only handle link", () => {
    expect(
      wouldLockOut([{ provider: "google", identifier: null, connectedAt: null }], "tiktok"),
    ).toBe(false);
  });

  it("uses the exact required message", () => {
    expect(LAST_LOGIN_METHOD_MESSAGE).toBe(
      "You need at least 1 login method to keep your account",
    );
  });
});
