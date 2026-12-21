import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  paid: [] as Array<{ plan_id: string }>,
  trials: [] as Array<{ plan_id: string }>,
  lifetime: [] as Array<{ plan: string }>,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const rows =
        table === "user_subscriptions"
          ? state.paid
          : table === "subscription_trials"
            ? state.trials
            : state.lifetime;
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        or: () => builder,
        gt: () => builder,
        then: (resolve: (value: { data: typeof rows }) => unknown) =>
          Promise.resolve(resolve({ data: rows })),
      };
      return builder;
    },
  },
}));

import { callerPlanId, callerQualityTier, planIncludesPlan } from "@/lib/appEntitlements.server";

beforeEach(() => {
  state.paid = [];
  state.trials = [];
  state.lifetime = [];
});

describe("server plan entitlements", () => {
  it("recognizes account-backed Pro and VIP trial quality", async () => {
    state.trials = [{ plan_id: "pro" }];
    await expect(callerPlanId("user-123")).resolves.toBe("pro");
    await expect(callerQualityTier("user-123")).resolves.toBe("4k");

    state.trials = [{ plan_id: "vip" }];
    await expect(callerPlanId("user-123")).resolves.toBe("vip");
    await expect(callerQualityTier("user-123")).resolves.toBe("8k");
  });

  it("recognizes a paid Pro plan and its included Plus benefits", async () => {
    state.paid = [{ plan_id: "pro" }];
    const plan = await callerPlanId("user-123");
    expect(plan).toBe("pro");
    expect(planIncludesPlan(plan, "plus")).toBe(true);
    expect(planIncludesPlan(plan, "vip")).toBe(false);
  });

  it("uses the highest live plan when a paid plan and trial overlap", async () => {
    state.paid = [{ plan_id: "plus" }];
    state.trials = [{ plan_id: "vip" }];
    await expect(callerPlanId("user-123")).resolves.toBe("vip");
  });

  it("recognizes lifetime All Access", async () => {
    state.lifetime = [{ plan: "all" }];
    const plan = await callerPlanId("user-123");
    expect(plan).toBe("all");
    expect(planIncludesPlan(plan, "vip")).toBe(true);
    expect(planIncludesPlan(plan, "pro")).toBe(true);
    expect(planIncludesPlan(plan, "plus")).toBe(true);
    await expect(callerQualityTier("user-123")).resolves.toBe("8k");
  });

  it("gives Pro 4K and VIP 8K and honors standalone quality add-ons", async () => {
    state.paid = [{ plan_id: "plus" }];
    await expect(callerQualityTier("user-123")).resolves.toBe("1080p");

    state.paid = [{ plan_id: "pro" }];
    await expect(callerQualityTier("user-123")).resolves.toBe("4k");

    state.paid = [{ plan_id: "vip" }];
    await expect(callerQualityTier("user-123")).resolves.toBe("8k");

    state.paid = [{ plan_id: "4k" }];
    await expect(callerQualityTier("user-123")).resolves.toBe("4k");

    state.paid = [{ plan_id: "8k" }];
    await expect(callerQualityTier("user-123")).resolves.toBe("8k");
  });
});
