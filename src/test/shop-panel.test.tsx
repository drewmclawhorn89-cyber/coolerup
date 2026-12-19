import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, ...props }: { children: ReactNode; to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: () => ({
          limit: async () => ({
            data: [
              {
                id: "ord-coolerup-1",
                card_id: "coolerup-sub-plus",
                card_name: "Coolerup Plus · 1 Month",
                amount_cents: 500,
                recipient_email: "drew@example.com",
                status: "delivered",
                code: "COOL-PLUS-1234",
                redemption_url: "/redeem",
                created_at: "2026-12-08T00:00:00Z",
              },
              {
                id: "ord-visa-1",
                card_id: "visa-prepaid",
                card_name: "Visa Prepaid",
                amount_cents: 2500,
                recipient_email: "drew@example.com",
                status: "delivered",
                code: "VISA-9999",
                redemption_url: "https://example.com/visa",
                created_at: "2026-12-08T00:00:00Z",
              },
            ],
          }),
        }),
      }),
    }),
  },
}));

vi.mock("@/lib/subscriptions", () => ({
  useExclusiveShopUnlocked: () => false,
}));

vi.mock("@/components/SubscriptionGiftCardSheet", () => ({
  SubscriptionGiftCardSheet: () => null,
}));

import { ShopPanel } from "@/components/ShopPanel";

afterEach(() => {
  cleanup();
});

describe("ShopPanel gift card visibility", () => {
  it("renders free milestone gift cards alongside Coolerup subscription gift cards and excludes paid Visa orders", async () => {
    render(<ShopPanel handle="drew" userId="11111111-1111-1111-1111-111111111111" posts={3} />);

    expect(screen.getByText("Free Gift Cards")).toBeTruthy();
    expect(screen.getAllByText("Free · $0").length).toBeGreaterThanOrEqual(20);
    expect(screen.getByLabelText("Your creator milestone stats")).toBeTruthy();
    expect(screen.getByText("Starbucks")).toBeTruthy();
    expect(screen.getByText("Spotify")).toBeTruthy();
    expect(screen.getByText("Roblox")).toBeTruthy();
    expect(screen.getByText("Amazon")).toBeTruthy();
    expect(screen.getByText("Visa Prepaid")).toBeTruthy();

    expect(screen.getByText("Coolerup Subscription Gift Cards")).toBeTruthy();
    expect(screen.getByText("Coolerup Plus")).toBeTruthy();
    expect(screen.getByText("Coolerup Pro")).toBeTruthy();
    expect(screen.getByText("Coolerup VIP")).toBeTruthy();
    expect(screen.getByText("Profile Unlocks")).toBeTruthy();

    expect(screen.queryByText("Real Visa Gift Cards")).toBeNull();
    expect(await screen.findByText(/Coolerup Plus · 1 Month/)).toBeTruthy();
    expect(screen.queryByText(/VISA-9999/)).toBeNull();
  });
});
