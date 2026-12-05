import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  userId: "user-123" as string | null,
  dbRows: [] as Array<Record<string, unknown>>,
  trialRows: [] as Array<Record<string, unknown>>,
  dbError: null as { message: string } | null,
  upsertError: null as { message: string } | null,
  codeRows: [] as Array<Record<string, unknown>>,
  rpcThenable: false,
  cancelFnMock: vi.fn(async () => ({ ok: true })),
}));

let accountSubs: typeof import("@/lib/accountSubscriptions");
let subs: typeof import("@/lib/subscriptions");
let creatorMembership: typeof import("@/lib/creatorMembership");
let stripeServer: typeof import("@/lib/stripe.server");

const HANDLE = "alex_tester";

beforeAll(async () => {
  vi.resetModules();

  vi.doMock("@/integrations/supabase/client", () => {
    const from = (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        neq: () => builder,
        upsert: () => ({
          then: (resolve: (v: unknown) => void) =>
            Promise.resolve(resolve({ data: null, error: state.upsertError })),
        }),
        update: () => builder,
        then: (resolve: (v: unknown) => void) =>
          Promise.resolve(
            resolve({
              data: table === "subscription_trials" ? state.trialRows : state.dbRows,
              error: state.dbError,
            }),
          ),
      };
      return builder;
    };
    return {
      supabase: {
        auth: {
          getUser: async () => ({
            data: { user: state.userId ? { id: state.userId } : null },
          }),
        },
        from,
        rpc: (name: string) => {
          const result = {
            data: name === "my_code_subscriptions" ? state.codeRows : null,
            error: null,
          };
          // The real Supabase RPC builder is awaitable but has no `.catch()`.
          if (state.rpcThenable) {
            return {
              then: (resolve: (value: typeof result) => unknown) =>
                Promise.resolve(resolve(result)),
            };
          }
          return Promise.resolve(result);
        },
      },
    };
  });

  vi.doMock("@/lib/payments.functions", () => ({
    cancelAppSubscription: state.cancelFnMock,
    chargePlanWithGooglePay: vi.fn(),
    createAppSubscriptionCheckout: vi.fn(),
    confirmAppSubscriptionCheckout: vi.fn(),
    saveCardForTrial: vi.fn(),
    paymentStatus: vi.fn(),
  }));

  accountSubs = await import("@/lib/accountSubscriptions");
  subs = await import("@/lib/subscriptions");
  creatorMembership = await import("@/lib/creatorMembership");
  stripeServer = await import("@/lib/stripe.server");
});

beforeEach(() => {
  localStorage.clear();
  state.userId = "user-123";
  state.dbRows = [];
  state.trialRows = [];
  state.dbError = null;
  state.upsertError = null;
  state.codeRows = [];
  state.rpcThenable = false;
  state.cancelFnMock.mockClear();
});

afterEach(() => {
  delete process.env["STRIPE_SECRET_KEY"];
  delete process.env["STRIPE_SANDBOX_API_KEY"];
  delete process.env["STRIPE_LIVE_API_KEY"];
  delete process.env["LOVABLE_API_KEY"];
});

describe("accountSubscriptions RLS safety, code sync & expiry", () => {
  it("preserves local cache if client RLS blocks setting status = active directly", async () => {
    state.upsertError = { message: "new row violates row-level security policy" };

    subs.activatePaidSubscription(HANDLE, {
      planId: "vip",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    await new Promise((r) => setTimeout(r, 20));

    const current = subs.getSubscription(HANDLE);
    expect(current?.status).toBe("active");
    expect(current?.planId).toBe("vip");
    expect(current?.source).toBe("payment");
    expect(accountSubs.cachedAccountSubscription(HANDLE)?.status).toBe("active");
  });

  it("synthesizes active gift-code grants via my_code_subscriptions even without a user_subscriptions row", async () => {
    const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
    state.dbRows = [];
    state.codeRows = [
      {
        code: "VIPGIFT",
        plan: "premium",
        months: 1,
        redeemed_at: new Date().toISOString(),
        ends_at: futureIso,
      },
    ];

    const row = await accountSubs.loadAccountSubscription("user-123", HANDLE);
    expect(row?.plan_id).toBe("vip");
    expect(row?.status).toBe("active");
    expect(row?.plan_name).toBe("Code:VIPGIFT");

    const sub = subs.getSubscription(HANDLE);
    expect(sub?.status).toBe("active");
    expect(sub?.planId).toBe("vip");
    expect(sub?.source).toBe("code");
    expect(sub?.code).toBe("VIPGIFT");
  });

  it("distinguishes paid Stripe subscriptions with expires_at from code grants", () => {
    const futureIso = new Date(Date.now() + 30 * 86_400_000).toISOString();
    accountSubs.setCachedAccountSubscription(HANDLE, {
      planId: "pro",
      planName: "Pro",
      status: "active",
      startedAt: new Date().toISOString(),
      expiresAt: futureIso,
    });

    const sub = subs.getSubscription(HANDLE);
    expect(sub?.status).toBe("active");
    expect(sub?.source).toBe("payment");
    expect(sub?.code).toBeNull();
    expect(sub?.currentPeriodEnd).toBe(futureIso);
  });

  it("auto-expires active rows once currentPeriodEnd / expires_at is in the past", () => {
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    accountSubs.setCachedAccountSubscription(HANDLE, {
      planId: "plus",
      planName: "Plus",
      status: "active",
      startedAt: new Date(Date.now() - 31 * 86_400_000).toISOString(),
      expiresAt: pastIso,
    });

    expect(accountSubs.cachedAccountSubscription(HANDLE)?.status).toBe("expired");
    const sub = subs.getSubscription(HANDLE);
    expect(sub?.status).toBe("expired");
    expect(subs.isActive(sub)).toBe(false);
    expect(subs.hasOfflineAccess(HANDLE)).toBe(false);
  });

  it("calls server cancelAppSubscription when cancelling an account-backed subscription", async () => {
    subs.activatePaidSubscription(HANDLE, {
      planId: "plus",
      skipServerPersist: true,
    });

    subs.cancelSubscription(HANDLE);

    await vi.waitFor(() => {
      expect(state.cancelFnMock).toHaveBeenCalledWith({ data: { planId: "plus" } });
    });
    expect(subs.getSubscription(HANDLE)).toBeNull();
  });

  it("loads a saved VIP plan and unlocks AI calls with the real awaitable RPC shape", async () => {
    const now = new Date().toISOString();
    state.rpcThenable = true;
    state.dbRows = [
      {
        id: "vip-row",
        user_id: "user-123",
        plan_id: "vip",
        plan_name: "VIP",
        status: "active",
        started_at: now,
        expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        auto_renew: true,
        created_at: now,
        updated_at: now,
      },
    ];

    const row = await accountSubs.loadAccountSubscription("user-123", HANDLE);

    expect(row?.plan_id).toBe("vip");
    expect(row?.status).toBe("active");
    expect(subs.hasAiCallAccess(HANDLE)).toBe(true);
  });

  it("loads a saved Pro plan but keeps AI calls locked with the real awaitable RPC shape", async () => {
    const now = new Date().toISOString();
    state.rpcThenable = true;
    state.dbRows = [
      {
        id: "pro-row",
        user_id: "user-123",
        plan_id: "pro",
        plan_name: "Pro",
        status: "active",
        started_at: now,
        expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        auto_renew: true,
        created_at: now,
        updated_at: now,
      },
    ];

    const row = await accountSubs.loadAccountSubscription("user-123", HANDLE);

    expect(row?.plan_id).toBe("pro");
    expect(row?.status).toBe("active");
    expect(subs.hasAiCallAccess(HANDLE)).toBe(false);
  });

  it("does not restore a device plan or local trial after the account grants are canceled", async () => {
    subs.activatePaidSubscription(HANDLE, {
      planId: "vip",
      skipServerPersist: true,
    });
    localStorage.setItem(
      `trial:${HANDLE}:vip`,
      JSON.stringify({
        planId: "vip",
        startedAt: new Date().toISOString(),
        endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      }),
    );

    const row = await accountSubs.loadAccountSubscription("user-123", HANDLE);

    expect(row).toBeNull();
    expect(localStorage.getItem(`sub:${HANDLE}`)).toBeNull();
    expect(localStorage.getItem(`trial:${HANDLE}:vip`)).toBeNull();
    expect(subs.getSubscription(HANDLE)).toBeNull();
    expect(subs.hasAiCallAccess(HANDLE)).toBe(false);
  });

  it("loads an account-backed VIP trial and unlocks every VIP client perk", async () => {
    const now = new Date().toISOString();
    state.trialRows = [
      {
        id: "trial-row",
        user_id: "user-123",
        plan_id: "vip",
        started_at: now,
        expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        created_at: now,
        updated_at: now,
      },
    ];

    const row = await accountSubs.loadAccountSubscription("user-123", HANDLE);

    expect(row?.plan_id).toBe("vip");
    expect(row?.status).toBe("trialing");
    expect(subs.getSubscription(HANDLE)?.source).toBe("trial");
    expect(subs.hasAdFreeAccess(HANDLE)).toBe(true);
    expect(subs.hasExclusiveShopAccess(HANDLE)).toBe(true);
    expect(subs.hasMusicOfflineAccess(HANDLE)).toBe(true);
    expect(subs.hasBackgroundPlayAccess(HANDLE)).toBe(true);
    expect(subs.hasAiCallAccess(HANDLE)).toBe(true);
  });
});

describe("creator membership environment & Stripe configuration detection", () => {
  it("classifies publishable keys into sandbox / live / null", () => {
    expect(creatorMembership.membershipEnvironment("pk_test_123")).toBe("sandbox");
    expect(creatorMembership.membershipEnvironment("pk_live_123")).toBe("live");
    expect(creatorMembership.membershipEnvironment("")).toBeNull();
    expect(creatorMembership.membershipEnvironment("invalid_key")).toBeNull();
  });

  it("detects both gateway keys and direct Stripe secret keys per environment", () => {
    expect(stripeServer.isStripeEnvConfigured("sandbox")).toBe(false);
    expect(stripeServer.isStripeEnvConfigured("live")).toBe(false);

    process.env["STRIPE_SECRET_KEY"] = "sk_test_abc";
    expect(stripeServer.isStripeEnvConfigured("sandbox")).toBe(true);
    expect(stripeServer.isStripeEnvConfigured("live")).toBe(false);

    process.env["STRIPE_SECRET_KEY"] = "sk_live_abc";
    expect(stripeServer.isStripeEnvConfigured("sandbox")).toBe(false);
    expect(stripeServer.isStripeEnvConfigured("live")).toBe(true);

    delete process.env["STRIPE_SECRET_KEY"];
    process.env["LOVABLE_API_KEY"] = "lv_key";
    process.env["STRIPE_SANDBOX_API_KEY"] = "sb_conn";
    expect(stripeServer.isStripeEnvConfigured("sandbox")).toBe(true);
    expect(stripeServer.isStripeEnvConfigured("live")).toBe(false);
  });
});

describe("persistServerAppSubscription schema-cache fallback", () => {
  it("falls back to base user_subscriptions columns when PostgREST reports PGRST204 on 'source'", async () => {
    vi.resetModules();
    const upsertCalls: Array<Record<string, unknown>> = [];
    const cancelNeq = vi.fn().mockResolvedValue({ error: null });
    const cancelEq = vi.fn().mockReturnValue({ neq: cancelNeq });
    const cancelUpdate = vi.fn().mockReturnValue({ eq: cancelEq });

    vi.doMock("@/integrations/supabase/client.server", () => ({
      supabaseAdmin: {
        from: () => ({
          upsert: vi.fn(async (values: Record<string, unknown>) => {
            upsertCalls.push(values);
            if ("source" in values || "stripe_subscription_id" in values) {
              return {
                error: {
                  code: "PGRST204",
                  message:
                    "Could not find the 'source' column of 'user_subscriptions' in the schema cache",
                },
              };
            }
            return { error: null };
          }),
          update: cancelUpdate,
        }),
      },
    }));

    const { persistServerAppSubscription } = await import("@/lib/appSubscription.server");

    await expect(
      persistServerAppSubscription({
        userId: "user-123",
        planId: "vip",
        planName: "VIP",
        status: "active",
        startedAt: "2026-12-04T00:00:00.000Z",
        expiresAt: "2027-01-04T00:00:00.000Z",
        autoRenew: true,
        source: "payment",
        stripeSubscriptionId: "sub_123",
        stripeCustomerId: "cus_123",
      }),
    ).resolves.toBeUndefined();

    expect(upsertCalls.length).toBe(3);
    expect(upsertCalls[0]).toHaveProperty("source", "payment");
    expect(upsertCalls[1]).not.toHaveProperty("source");
    expect(upsertCalls[1]).toHaveProperty("stripe_subscription_id", "sub_123");
    expect(upsertCalls[2]).not.toHaveProperty("source");
    expect(upsertCalls[2]).not.toHaveProperty("stripe_subscription_id");
    expect(upsertCalls[2]).toMatchObject({
      user_id: "user-123",
      plan_id: "vip",
      status: "active",
    });
    expect(cancelUpdate).toHaveBeenCalledTimes(1);
  });

  it("does not reactivate a canceled paid plan when a later Stripe webhook arrives", async () => {
    vi.resetModules();
    const upsert = vi.fn(async () => ({ error: null }));
    const cancelNeq = vi.fn().mockResolvedValue({ error: null });
    const cancelEq = vi.fn().mockReturnValue({ neq: cancelNeq });
    const cancelUpdate = vi.fn().mockReturnValue({ eq: cancelEq });

    vi.doMock("@/lib/stripe.server", () => ({
      createStripeClient: () => ({
        subscriptions: {
          retrieve: vi.fn(async () => ({
            id: "sub_cancelled",
            status: "active",
            cancel_at_period_end: true,
            metadata: { kind: "app_subscription", userId: "user-123", planId: "vip" },
            items: { data: [{ current_period_end: 1_800_000_000 }] },
            latest_invoice: { status: "paid" },
            customer: "cus_123",
          })),
        },
      }),
    }));
    vi.doMock("@/integrations/supabase/client.server", () => ({
      supabaseAdmin: {
        from: () => ({ upsert, update: cancelUpdate }),
      },
    }));

    const { syncAppSubscriptionFromStripe } = await import("@/lib/appSubscription.server");
    await syncAppSubscriptionFromStripe("sub_cancelled", "sandbox");

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "user-123",
        plan_id: "vip",
        status: "cancelled",
        auto_renew: false,
        stripe_subscription_id: "sub_cancelled",
      }),
      { onConflict: "user_id,plan_id" },
    );
    expect(cancelUpdate).not.toHaveBeenCalled();
  });
});
