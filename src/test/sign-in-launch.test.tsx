import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const state = vi.hoisted(() => ({ ready: false, user: null as { id: string } | null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => state, OPEN_AUTH_EVENT: "loop-open-auth" }));
vi.mock("@/lib/firebase", () => ({ clearFirebaseRecaptcha: vi.fn(), confirmFirebasePhoneCode: vi.fn(), sendFirebasePhoneCode: vi.fn() }));
vi.mock("@/components/EmailAuthForm", () => ({ EmailAuthForm: () => null }));
vi.mock("@/components/KidsPinModal", () => ({ KidsPinModal: () => null }));
import { PhoneAuthDialog } from "@/components/PhoneAuthDialog";

describe("sign-in on app launch", () => {
  beforeEach(() => { state.ready = false; state.user = null; });
  it("waits until the saved session has loaded", () => {
    render(<PhoneAuthDialog />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("opens for a signed-out visitor after loading the session", () => {
    const view = render(<PhoneAuthDialog />);
    state.ready = true;
    view.rerender(<PhoneAuthDialog />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
  it("does not prompt a returning signed-in user", () => {
    state.ready = true;
    state.user = { id: "returning-account" };
    render(<PhoneAuthDialog />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("keeps a dismissed prompt closed during this launch", () => {
    state.ready = true;
    const view = render(<PhoneAuthDialog />);
    fireEvent.click(screen.getByRole("button", { name: /^Close$/ }));
    view.rerender(<PhoneAuthDialog />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("closes the prompt after successful sign-in", () => {
    state.ready = true;
    const view = render(<PhoneAuthDialog />);
    state.user = { id: "newly-signed-in-account" };
    view.rerender(<PhoneAuthDialog />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});