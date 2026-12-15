import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  claimFreeSubscription: vi.fn(),
  refreshAccountSubscription: vi.fn(async () => null),
}));

vi.mock("@/lib/subscriptions.functions", () => ({
  claimFreeSubscription: mocks.claimFreeSubscription,
}));

vi.mock("@/lib/accountSubscriptions", async () => {
  const actual = await vi.importActual<typeof import("@/lib/accountSubscriptions")>(
    "@/lib/accountSubscriptions",
  );
  return {
    ...actual,
    refreshAccountSubscription: mocks.refreshAccountSubscription,
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));

import { SubscriptionsPanel } from "@/components/SubscriptionsPanel";
import {
  PLANS,
  PLAN_FOLLOWER_REQUIREMENTS,
  activateFreeSubscription,
  formatPlanPrice,
  getSubscription,
  meetsPlanFollowerRequirement,
  requiredFollowersForPlan,
} from "@/lib/subscriptions";

describe("free subscriptions with follower requirements", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.claimFreeSubscription.mockImplementation(
      async ({ data }: { data: { planId: string } }) => ({
        ok: true,
        planId: data.planId,
        followerCount: 350,
        requiredFollowers: requiredFollowersForPlan(data.planId),
      }),
    );
  });

  it("sets all plans to Free ($0) and enforces 100 / 200 / 300 follower gates", () => {
    expect(PLAN_FOLLOWER_REQUIREMENTS).toEqual({
      plus: 100,
      pro: 200,
      vip: 300,
      all: 0,
    });
    for (const plan of PLANS) {
      expect(plan.price).toBe(0);
      expect(formatPlanPrice(plan.price)).toBe("Free");
    }
    expect(requiredFollowersForPlan("plus")).toBe(100);
    expect(requiredFollowersForPlan("pro")).toBe(200);
    expect(requiredFollowersForPlan("vip")).toBe(300);
  });

  it("enforces follower thresholds at boundaries and lets @drewmclawhorn3 and admins pass", () => {
    expect(meetsPlanFollowerRequirement("plus", 99)).toBe(false);
    expect(meetsPlanFollowerRequirement("plus", 100)).toBe(true);
    expect(meetsPlanFollowerRequirement("pro", 199)).toBe(false);
    expect(meetsPlanFollowerRequirement("pro", 200)).toBe(true);
    expect(meetsPlanFollowerRequirement("vip", 299)).toBe(false);
    expect(meetsPlanFollowerRequirement("vip", 300)).toBe(true);

    expect(meetsPlanFollowerRequirement("vip", 0, true)).toBe(true);
    expect(meetsPlanFollowerRequirement("vip", 0, false, "drewmclawhorn3")).toBe(true);
    expect(meetsPlanFollowerRequirement("unknown", 500, true)).toBe(false);
  });

  it("blocks activateFreeSubscription below the tier follower threshold and unlocks once met", () => {
    const tooFewForPlus = activateFreeSubscription("creator", {
      planId: "plus",
      followerCount: 99,
      skipServerPersist: true,
    });
    expect(tooFewForPlus.ok).toBe(false);
    expect(getSubscription("creator")).toBeNull();

    const plusOk = activateFreeSubscription("creator", {
      planId: "plus",
      followerCount: 100,
      skipServerPersist: true,
    });
    expect(plusOk).toEqual({ ok: true });
    expect(getSubscription("creator")?.planId).toBe("plus");
    expect(getSubscription("creator")?.source).toBe("free");

    const tooFewForPro = activateFreeSubscription("creator", {
      planId: "pro",
      followerCount: 199,
      skipServerPersist: true,
    });
    expect(tooFewForPro.ok).toBe(false);
    expect(getSubscription("creator")?.planId).toBe("plus");

    const proOk = activateFreeSubscription("creator", {
      planId: "pro",
      followerCount: 200,
      skipServerPersist: true,
    });
    expect(proOk).toEqual({ ok: true });
    expect(getSubscription("creator")?.planId).toBe("pro");

    const tooFewForVip = activateFreeSubscription("creator", {
      planId: "vip",
      followerCount: 299,
      skipServerPersist: true,
    });
    expect(tooFewForVip.ok).toBe(false);

    const vipOk = activateFreeSubscription("creator", {
      planId: "vip",
      followerCount: 300,
      skipServerPersist: true,
    });
    expect(vipOk).toEqual({ ok: true });
    expect(getSubscription("creator")?.planId).toBe("vip");
  });

  it("locks all plans in SubscriptionsPanel when user has 50 followers", () => {
    render(<SubscriptionsPanel handle="new_user" followerCount={50} />);

    expect(screen.getAllByText("Free").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText("100 followers")).toBeTruthy();
    expect(screen.getByText("200 followers")).toBeTruthy();
    expect(screen.getByText("300 followers")).toBeTruthy();

    expect(screen.getByRole("button", { name: "Need 100 followers (50/100)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Need 200 followers (50/200)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Need 300 followers (50/300)" })).toBeDisabled();
  });

  it("unlocks Plus at 100 followers while keeping Pro and VIP locked, and activates on click", async () => {
    render(<SubscriptionsPanel handle="rising_user" followerCount={100} />);

    const unlockPlus = screen.getByRole("button", { name: "Unlock Plus — Free" });
    expect(unlockPlus).toBeEnabled();
    expect(screen.getByRole("button", { name: "Need 200 followers (100/200)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Need 300 followers (100/300)" })).toBeDisabled();

    await act(async () => {
      fireEvent.click(unlockPlus);
    });

    await waitFor(() => {
      expect(mocks.claimFreeSubscription).toHaveBeenCalledWith({ data: { planId: "plus" } });
      expect(getSubscription("rising_user")?.planId).toBe("plus");
    });
  });

  it("unlocks Pro at 200 followers while keeping VIP locked", () => {
    render(<SubscriptionsPanel handle="mid_creator" followerCount={200} />);

    expect(screen.getByRole("button", { name: "Unlock Plus — Free" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Unlock Pro — Free" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Need 300 followers (200/300)" })).toBeDisabled();
  });

  it("unlocks VIP at 300 followers and activates VIP on click", async () => {
    render(<SubscriptionsPanel handle="star_creator" followerCount={300} />);

    const unlockVip = screen.getByRole("button", { name: "Unlock VIP — Free" });
    expect(unlockVip).toBeEnabled();

    await act(async () => {
      fireEvent.click(unlockVip);
    });

    await waitFor(() => {
      expect(mocks.claimFreeSubscription).toHaveBeenCalledWith({ data: { planId: "vip" } });
      expect(getSubscription("star_creator")?.planId).toBe("vip");
    });
  });

  it("allows @drewmclawhorn3 to unlock all tiers immediately via seeded >10k followers", () => {
    render(<SubscriptionsPanel handle="drewmclawhorn3" followerCount={0} />);

    expect(screen.getByRole("button", { name: "Unlock Plus — Free" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Unlock Pro — Free" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Unlock VIP — Free" })).toBeEnabled();
  });
});
