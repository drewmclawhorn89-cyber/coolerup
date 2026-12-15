import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  value: {
    ready: true,
    user: { id: "user-1" } as { id: string } | null,
    isAdmin: false,
    signOut: vi.fn(),
  },
}));
const fetchAgeVerification = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));
vi.mock("@tanstack/react-router", () => ({ useRouterState: () => "/" }));
vi.mock("@/components/AgeVerificationDialog", () => ({
  AgeVerificationPanel: () => <div>id form</div>,
}));
vi.mock("@/lib/ageVerification", () => ({
  clearAgeVerificationCache: vi.fn(),
  fetchAgeVerification,
}));

import { IdGate } from "@/components/IdGate";

const check = (status: string, exempt = false, idRequired?: boolean | null) => ({
  status,
  documentType: null,
  country: null,
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
  isAdult: false,
  exempt,
  ...(idRequired == null ? {} : { idRequired }),
});

describe("ID lock screen", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    fetchAgeVerification.mockReset();
    auth.value = { ready: true, user: { id: "user-1" }, isAdmin: false, signOut: vi.fn() };
  });

  it("replaces the app for a UK account with no approved ID", async () => {
    fetchAgeVerification.mockResolvedValue(check("none", false, true));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    expect(await screen.findByText("Verify your ID to use Coolerup")).toBeTruthy();
    expect(screen.getByText("id form")).toBeTruthy();
    expect(screen.queryByText("the app")).toBeNull();
  });

  it("keeps the app hidden while a UK ID waits for approval", async () => {
    fetchAgeVerification.mockResolvedValue(check("pending", false, true));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    expect(await screen.findByText(/waiting for approval/)).toBeTruthy();
    expect(screen.queryByText("the app")).toBeNull();
  });

  it("never shows the app before the answer arrives", () => {
    fetchAgeVerification.mockReturnValue(new Promise(() => {}));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    expect(screen.queryByText("the app")).toBeNull();
  });

  it("opens the app once the ID is approved", async () => {
    fetchAgeVerification.mockResolvedValue(check("approved", false, true));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    await waitFor(() => expect(screen.getByText("the app")).toBeTruthy());
  });

  it("never locks an account outside the UK", async () => {
    fetchAgeVerification.mockResolvedValue(check("none", false, false));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    await waitFor(() => expect(screen.getByText("the app")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("never falsely treats a lookup error as UK", async () => {
    fetchAgeVerification.mockRejectedValue(new Error("Region check failed"));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    await waitFor(() => expect(screen.getByText("the app")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("never falsely treats a missing idRequired flag as UK", async () => {
    fetchAgeVerification.mockResolvedValue(check("none", false, null));
    render(
      <IdGate>
        <div>the app missing flag</div>
      </IdGate>,
    );
    await waitFor(() => expect(screen.getByText("the app missing flag")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("locks a UK account without an ID", async () => {
    fetchAgeVerification.mockResolvedValue(check("none", false, true));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    await screen.findByRole("dialog");
    expect(screen.queryByText("the app")).toBeNull();
  });

  it("never locks the owner out", async () => {
    auth.value = { ...auth.value, isAdmin: true };
    fetchAgeVerification.mockResolvedValue(check("none", false, true));
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    await waitFor(() => expect(screen.getByText("the app")).toBeTruthy());
  });

  it("leaves signed-out visitors browsing", () => {
    auth.value = { ...auth.value, user: null };
    render(
      <IdGate>
        <div>the app</div>
      </IdGate>,
    );
    expect(screen.getByText("the app")).toBeTruthy();
    expect(fetchAgeVerification).not.toHaveBeenCalled();
  });
});
