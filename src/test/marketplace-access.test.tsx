import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "marketplace-user" } as { id: string } | null,
  ready: true,
  handle: "marketplace-user",
  isAdmin: false,
  count: 99,
  loading: false,
  met: false,
  signIn: vi.fn(),
  marketplaceRows: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: state.user,
    ready: state.ready,
    handle: state.handle,
    isAdmin: state.isAdmin,
    signIn: state.signIn,
  }),
}));

vi.mock("@/lib/followerRequirement", () => ({
  MARKETPLACE_REQUIRED_FOLLOWERS: 100,
  marketplaceFollowerRequirementText: (count: number) =>
    `You need 100 followers for this. You have ${count}.`,
  useFollowerRequirement: () => ({
    count: state.count,
    loading: state.loading,
    met: state.met,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: vi.fn() } },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: { from: (...args: unknown[]) => state.marketplaceRows(...args) },
}));

import { Marketplace } from "@/components/Marketplace";

describe("Marketplace follower gate", () => {
  beforeEach(() => {
    state.user = { id: "marketplace-user" };
    state.ready = true;
    state.handle = "marketplace-user";
    state.isAdmin = false;
    state.count = 99;
    state.loading = false;
    state.met = false;
    state.signIn.mockReset();
    state.marketplaceRows.mockReset();
    const query = {
      select: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    state.marketplaceRows.mockReturnValue(query);
  });

  it("blocks browsing and listing creation below 100 followers", () => {
    render(<Marketplace />);
    expect(screen.getByText("Marketplace unlocks at 100 followers")).toBeVisible();
    expect(screen.getByText("You need 100 followers for this. You have 99.")).toBeVisible();
    expect(screen.queryByPlaceholderText("Search Marketplace")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sell an item" })).not.toBeInTheDocument();
    expect(state.marketplaceRows).not.toHaveBeenCalled();
  });

  it("unlocks the Marketplace at exactly 100 followers", () => {
    state.count = 100;
    state.met = true;
    render(<Marketplace />);
    expect(screen.getByPlaceholderText("Search Marketplace")).toBeVisible();
    expect(screen.getByRole("button", { name: "Sell an item" })).toBeVisible();
    expect(state.marketplaceRows).toHaveBeenCalledWith("marketplace_items");
  });

  it("asks signed-out visitors to sign in before checking access", () => {
    state.user = null;
    render(<Marketplace />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(state.signIn).toHaveBeenCalledOnce();
    expect(state.marketplaceRows).not.toHaveBeenCalled();
  });
});
