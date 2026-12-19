import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  submit: vi.fn(),
  get: vi.fn(),
  cancel: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ handle: "fixture" }) }));
vi.mock("@/lib/accountSubscriptions", () => ({ refreshAccountSubscription: mocks.refresh }));
vi.mock("@/lib/manualVenmo.functions", () => ({
  startManualVenmo: mocks.start,
  submitManualVenmo: mocks.submit,
  getManualVenmoOrder: mocks.get,
  cancelManualVenmo: mocks.cancel,
}));
const order = {
  id: "order-fixture",
  user_id: "buyer-fixture",
  item_label: "Plus",
  amount_cents: 2400,
  status: "pending",
  metadata: { method: "venmo", recipient: "Configured-Handle", submitted: false },
};
describe("reviewed Venmo checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.start.mockResolvedValue({ order });
    mocks.submit.mockResolvedValue({ ok: true });
    mocks.get.mockResolvedValue({
      order: { ...order, metadata: { ...order.metadata, submitted: true } },
    });
    vi.spyOn(window, "open").mockReturnValue(null);
  });
  it("opens the configured universal link after creating a server-priced order, without unlocking", async () => {
    const replace = vi.fn(),
      onApproved = vi.fn();
    vi.mocked(window.open).mockReturnValue({
      opener: window,
      location: { replace },
      close: vi.fn(),
    } as unknown as Window);
    render(
      <ManualVenmoButton
        request={{ purpose: "plan", planId: "plus", billing: "yearly" }}
        onApproved={onApproved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay with Venmo" }));
    const link = await screen.findByRole("link", { name: /Pay with Venmo/ });
    const url = new URL(link.getAttribute("href")!);
    expect(url.pathname).toBe("/Configured-Handle");
    expect(url.searchParams.get("amount")).toBe("24.00");
    expect(url.searchParams.get("note")).toBe("Coolerup order order-fixture");
    expect(replace).toHaveBeenCalledWith(url.toString());
    expect(onApproved).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("requires payer submission then server approval before refreshing access", async () => {
    const onApproved = vi.fn();
    render(
      <ManualVenmoButton request={{ purpose: "plan", planId: "plus" }} onApproved={onApproved} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay with Venmo" }));
    await screen.findByRole("link", { name: /Pay with Venmo/ });
    expect(screen.getByRole("button", { name: /I paid/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your Venmo username"), {
      target: { value: "Fixture-Payer" },
    });
    fireEvent.click(screen.getByRole("button", { name: /I paid/ }));
    await screen.findByText(/Payment submitted for review/);
    expect(onApproved).not.toHaveBeenCalled();
    mocks.get.mockResolvedValue({ order: { ...order, status: "approved" } });
    fireEvent.focus(window);
    await waitFor(() => expect(onApproved).toHaveBeenCalledOnce());
    expect(mocks.refresh).toHaveBeenCalledWith("fixture");
  });
  it("prevents duplicate order creation while a request is pending", () => {
    mocks.start.mockImplementation(() => new Promise(() => {}));
    render(<ManualVenmoButton request={{ purpose: "coins", packId: "fixture" }} />);
    const button = screen.getByRole("button", { name: "Pay with Venmo" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(button).toBeDisabled();
  });
  it("shows configuration errors and closes a reserved popup without granting access", async () => {
    const close = vi.fn(),
      onApproved = vi.fn();
    vi.mocked(window.open).mockReturnValue({ opener: window, close } as unknown as Window);
    mocks.start.mockResolvedValue({ error: "Venmo recipient is not configured." });
    render(
      <ManualVenmoButton
        request={{ purpose: "coins", packId: "fixture" }}
        onApproved={onApproved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pay with Venmo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Venmo recipient is not configured.",
    );
    expect(close).toHaveBeenCalledOnce();
    expect(onApproved).not.toHaveBeenCalled();
  });
});
