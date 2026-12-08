import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type TableName =
  | "profiles"
  | "user_roles"
  | "pending_purchases"
  | "user_subscriptions"
  | "creator_memberships"
  | "videos"
  | "full_videos"
  | "video_purchases"
  | "user_coins"
  | "coin_purchases"
  | "coin_venmo_orders"
  | "subscription_codes"
  | "gift_card_orders"
  | "notifications";

function emptyTables(): Record<TableName, Row[]> {
  return {
    profiles: [
      { id: "owner-1", handle: "drewmclawhorn3", display_name: "Drew", is_admin: true },
      { id: "buyer-1", handle: "buyer1", display_name: "Buyer One", is_admin: false },
      { id: "creator-1", handle: "starcreator", display_name: "Star Creator", is_admin: false },
    ],
    user_roles: [],
    pending_purchases: [],
    user_subscriptions: [],
    creator_memberships: [],
    videos: [{ id: "vid-1", user_id: "creator-1", is_paid: true, price_cents: 299, caption: "Behind the Scenes" }],
    full_videos: [{ id: "full-1", user_id: "creator-1", is_paid: true, price_cents: 499, title: "Full Special" }],
    video_purchases: [],
    user_coins: [],
    coin_purchases: [],
    coin_venmo_orders: [],
    subscription_codes: [],
    gift_card_orders: [],
    notifications: [],
  };
}

const state = vi.hoisted(() => ({
  tables: {} as Record<TableName, Row[]>,
  extraTables: {} as Record<string, Row[]>,
  rpcHandler: null as null | ((fn: string, params?: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>),
  tableErrorHook: null as null | ((op: string, table: string, payload?: unknown) => { code?: string; message?: string } | null),
  nextId: 1,
}));

function resetDb() {
  state.nextId = 1;
  state.rpcHandler = null;
  state.tableErrorHook = null;
  state.extraTables = {};
  state.tables = emptyTables();
}

function getTableRows(table: string): Row[] {
  if (table in state.tables) {
    return state.tables[table as TableName];
  }
  return (state.extraTables[table] ??= []);
}

function makeQuery(table: string) {
  let op: "select" | "insert" | "update" | "upsert" = "select";
  let payload: unknown = null;
  const filters: Array<(row: Row) => boolean> = [];
  let orderBy: { column: string; ascending: boolean } | null = null;
  let maxRows: number | null = null;

  const matches = (row: Row) => filters.every((fn) => fn(row));

  const execute = async (): Promise<{
    data: Row[] | null;
    error: { code?: string; message?: string } | null;
  }> => {
    const hookErr = state.tableErrorHook?.(op, table, payload) ?? null;
    if (hookErr) return { data: null, error: hookErr };

    const rows = getTableRows(table);

    if (op === "select") {
      let result = rows.filter(matches).map((r) => ({ ...r }));
      if (orderBy) {
        const { column, ascending } = orderBy;
        result.sort((a, b) => {
          const av = String(a[column] ?? "");
          const bv = String(b[column] ?? "");
          return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (maxRows != null) result = result.slice(0, maxRows);
      return { data: result, error: null };
    }

    if (op === "insert") {
      const list = Array.isArray(payload) ? (payload as Row[]) : [payload as Row];
      const inserted: Row[] = [];
      for (const item of list) {
        if (table === "user_coins" && rows.some((r) => r["user_id"] === item["user_id"])) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        if (table === "subscription_codes" && rows.some((r) => r["code"] === item["code"])) {
          return { data: null, error: { code: "23505", message: "duplicate code" } };
        }
        if (
          table === "video_purchases" &&
          rows.some(
            (r) =>
              r["video_id"] === item["video_id"] &&
              r["kind"] === item["kind"] &&
              r["buyer_id"] === item["buyer_id"],
          )
        ) {
          return { data: null, error: { code: "23505", message: "duplicate purchase" } };
        }
        const record: Row = {
          id: item["id"] ?? `${table}-${state.nextId++}`,
          created_at: item["created_at"] ?? new Date().toISOString(),
          updated_at: item["updated_at"] ?? new Date().toISOString(),
          ...item,
        };
        rows.push(record);
        inserted.push({ ...record });
      }
      return { data: inserted, error: null };
    }

    if (op === "update") {
      const patch = payload as Row;
      const updated: Row[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        const current = rows[i];
        if (current && matches(current)) {
          const merged = { ...current, ...patch };
          rows[i] = merged;
          updated.push({ ...merged });
        }
      }
      return { data: updated, error: null };
    }

    if (op === "upsert") {
      const item = payload as Row;
      const idx = rows.findIndex((r) => r["id"] === item["id"]);
      if (idx >= 0) {
        const merged = { ...rows[idx], ...item };
        rows[idx] = merged;
        return { data: [{ ...merged }], error: null };
      }
      const record: Row = { id: item["id"] ?? `${table}-${state.nextId++}`, ...item };
      rows.push(record);
      return { data: [{ ...record }], error: null };
    }

    return { data: [], error: null };
  };

  const q: {
    select: () => typeof q;
    insert: (v: unknown) => typeof q;
    update: (v: unknown) => typeof q;
    upsert: (v: unknown) => typeof q;
    eq: (col: string, val: unknown) => typeof q;
    ilike: (col: string, pattern: string) => typeof q;
    in: (col: string, vals: unknown[]) => typeof q;
    neq: (col: string, val: unknown) => typeof q;
    order: (column: string, opts?: { ascending?: boolean }) => typeof q;
    limit: (count: number) => typeof q;
    maybeSingle: () => Promise<{ data: Row | null; error: { code?: string; message?: string } | null }>;
    single: () => Promise<{ data: Row | null; error: { code?: string; message?: string } | null }>;
    then: (
      onFulfilled?: ((value: unknown) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null,
    ) => Promise<unknown>;
  } = {
    select: () => q,
    insert: (v: unknown) => {
      op = "insert";
      payload = v;
      return q;
    },
    update: (v: unknown) => {
      op = "update";
      payload = v;
      return q;
    },
    upsert: (v: unknown) => {
      op = "upsert";
      payload = v;
      return q;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return q;
    },
    ilike: (col: string, pattern: string) => {
      filters.push((r) => String(r[col] ?? "").toLowerCase() === pattern.toLowerCase());
      return q;
    },
    in: (col: string, vals: unknown[]) => {
      filters.push((r) => vals.includes(r[col]));
      return q;
    },
    neq: (col: string, val: unknown) => {
      filters.push((r) => r[col] !== val);
      return q;
    },
    order: (column: string, opts?: { ascending?: boolean }) => {
      orderBy = { column, ascending: opts?.ascending ?? true };
      return q;
    },
    limit: (count: number) => {
      maxRows = count;
      return q;
    },
    maybeSingle: async () => {
      const res = await execute();
      return { data: res.data?.[0] ?? null, error: res.error };
    },
    single: async () => {
      const res = await execute();
      if (res.error) return { data: null, error: res.error };
      if (!res.data?.[0]) return { data: null, error: { message: "No rows" } };
      return { data: res.data[0], error: null };
    },
    then: (onFulfilled, onRejected) =>
      execute().then(onFulfilled ?? undefined, onRejected ?? undefined),
  };

  return q;
}

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validatorFn: ((d: unknown) => unknown) | null = null;
    const chain = {
      middleware: () => chain,
      validator: (v: (d: unknown) => unknown) => {
        validatorFn = v;
        return chain;
      },
      handler: (h: (args: { data: unknown; context: { userId: string } }) => unknown) => {
        return async ({
          data,
          context,
        }: {
          data: unknown;
          context?: { userId: string };
        }) => {
          const parsed = validatorFn ? validatorFn(data) : data;
          return h({ data: parsed, context: context ?? { userId: "owner-1" } });
        };
      },
    };
    return chain;
  },
}));

vi.mock("@/integrations/supabase/auth-middleware", () => ({
  requireSupabaseAuth: {},
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => makeQuery(table),
    rpc: async (fn: string, params?: Record<string, unknown>) => {
      if (state.rpcHandler) return state.rpcHandler(fn, params);
      return { data: null, error: { code: "42883", message: `missing rpc ${fn}` } };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id, email: `${id}@example.com`, user_metadata: {} } },
        }),
      },
    },
  },
}));

import { adminReviewPendingPurchase } from "@/lib/pendingPurchases.functions";
import { claimApprovedNotification } from "@/lib/pendingPurchases";

type ServerFnCall = (args: {
  data: { purchaseId: string; action: "approve" | "decline" };
  context?: { userId: string };
}) => Promise<{ ok: true; purchase: Row } | { ok: false; message: string }>;

const reviewFn = adminReviewPendingPurchase as unknown as ServerFnCall;

function seedPending(overrides: Row) {
  const row: Row = {
    id: `pp-${state.nextId++}`,
    user_id: "buyer-1",
    item_type: "plus",
    item_id: "plus",
    item_label: "Coolerup Plus (Monthly)",
    amount: 2,
    amount_cents: 200,
    status: "pending",
    metadata: {},
    reviewed_by: null,
    reviewed_at: null,
    created_at: "2026-12-08T10:00:00.000Z",
    updated_at: "2026-12-08T10:00:00.000Z",
    ...overrides,
  };
  state.tables.pending_purchases.push(row);
  return row;
}

describe("adminReviewPendingPurchase unlocks every Coolerup paid item cleanly", () => {
  beforeEach(() => {
    resetDb();
  });

  it("blocks anyone except @drewmclawhorn3 from approving purchases", async () => {
    const pp = seedPending({ id: "pp-unauth" });
    const res = await reviewFn({
      data: { purchaseId: String(pp["id"]), action: "approve" },
      context: { userId: "buyer-1" },
    });
    expect(res.ok).toBe(false);
    expect(state.tables.user_subscriptions).toHaveLength(0);
  });

  it("unlocks Plus/Pro/VIP into user_subscriptions even when source column is missing and extends active dates", async () => {
    state.tables.user_subscriptions.push({
      id: "sub-old-plus",
      user_id: "buyer-1",
      plan_id: "plus",
      plan_name: "Plus",
      status: "active",
      started_at: "2026-12-01T00:00:00.000Z",
      expires_at: "2027-01-01T00:00:00.000Z",
      updated_at: "2026-12-01T00:00:00.000Z",
    });
    state.tableErrorHook = (op, table, payload) => {
      if (
        (op === "update" || op === "insert") &&
        table === "user_subscriptions" &&
        payload &&
        typeof payload === "object" &&
        "source" in payload
      ) {
        return { code: "42703", message: 'column "source" of relation "user_subscriptions" does not exist' };
      }
      return null;
    };

    const pp = seedPending({ id: "pp-plus", item_type: "plus", item_id: "plus" });
    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });

    expect(res.ok).toBe(true);
    expect(state.tables.user_subscriptions).toHaveLength(1);
    const sub = state.tables.user_subscriptions[0]!;
    expect(sub["status"]).toBe("active");
    expect(sub["plan_id"]).toBe("plus");
    expect(Date.parse(String(sub["expires_at"]))).toBeGreaterThan(Date.parse("2027-01-15T00:00:00.000Z"));
  });

  it("unlocks Creator Membership into creator_memberships as active", async () => {
    const pp = seedPending({
      id: "pp-cm",
      item_type: "creator_membership",
      item_id: "creator-1",
      item_label: "@starcreator Creator Membership",
      amount: 9.99,
      amount_cents: 999,
      metadata: { creatorId: "creator-1", creatorHandle: "starcreator" },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(true);
    expect(state.tables.creator_memberships).toHaveLength(1);
    expect(state.tables.creator_memberships[0]).toMatchObject({
      creator_id: "creator-1",
      subscriber_id: "buyer-1",
      environment: "live",
      status: "active",
    });
  });

  it("unlocks Paid Video via fallback when grant_paid_video_purchase RPC is missing and old paid_with constraint rejects 'venmo'", async () => {
    state.tableErrorHook = (op, table, payload) => {
      if (
        op === "insert" &&
        table === "video_purchases" &&
        (payload as Row | undefined)?.["paid_with"] === "venmo"
      ) {
        return { code: "23514", message: 'violates check constraint "video_purchases_paid_with_check"' };
      }
      return null;
    };

    const pp = seedPending({
      id: "pp-video",
      item_type: "paid_video",
      item_id: "short:vid-1",
      item_label: "Paid Video: Behind the Scenes",
      amount: 2.99,
      amount_cents: 299,
      metadata: { kind: "short", videoId: "vid-1" },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(true);
    expect(state.tables.video_purchases).toHaveLength(1);
    expect(state.tables.video_purchases[0]).toMatchObject({
      video_id: "vid-1",
      kind: "short",
      buyer_id: "buyer-1",
      creator_id: "creator-1",
      amount_cents: 299,
      creator_cents: 239,
      paid_with: "card",
    });
    expect(state.tables.user_coins[0]).toMatchObject({
      user_id: "creator-1",
      diamonds: 239,
      total_earned: 239,
    });
  });

  it("unlocks Coins additively without clobbering existing wallet balance even without RPC", async () => {
    state.tables.user_coins.push({
      id: "uc-1",
      user_id: "buyer-1",
      balance: 250,
      total_recharged: 100,
      diamonds: 40,
      total_earned: 40,
    });
    state.tables.coin_venmo_orders.push({
      id: "cvo-1",
      user_id: "buyer-1",
      pack_id: "coins-500",
      coins: 500,
      amount_cents: 500,
      status: "pending",
    });

    const pp = seedPending({
      id: "pp-coins",
      item_type: "coins",
      item_id: "coins-500",
      item_label: "500 Coins (500 Coins)",
      amount: 5,
      amount_cents: 500,
      metadata: { packId: "coins-500", coins: 500, coinVenmoOrderId: "cvo-1" },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(true);
    expect(state.tables.user_coins[0]).toMatchObject({
      user_id: "buyer-1",
      balance: 750,
      total_recharged: 600,
      diamonds: 40,
    });
    expect(state.tables.coin_purchases).toHaveLength(1);
    expect(state.tables.coin_purchases[0]).toMatchObject({
      user_id: "buyer-1",
      pack_id: "coins-500",
      coins: 500,
      status: "paid",
      stripe_session_id: "venmo:pp-coins",
    });
    expect(state.tables.coin_venmo_orders[0]).toMatchObject({
      id: "cvo-1",
      status: "paid",
    });
  });

  it("unlocks Coolerup Subscription Gift Card, mints a redeemable code, and sends the code in Inbox notification", async () => {
    state.tables.gift_card_orders.push({
      id: "gco-sub-1",
      user_id: "buyer-1",
      card_id: "sub-pro",
      card_name: "Coolerup Pro Gift Card (3 months)",
      amount_cents: 2400,
      recipient_email: "friend@example.com",
      status: "pending",
    });

    const pp = seedPending({
      id: "pp-subgift",
      item_type: "subscription_gift",
      item_id: "pro:3:friend@example.com",
      item_label: "Coolerup Pro Gift Card (3 months)",
      amount: 24,
      amount_cents: 2400,
      metadata: {
        planId: "pro",
        months: 3,
        recipientEmail: "friend@example.com",
        giftCardOrderId: "gco-sub-1",
      },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(true);
    expect(state.tables.subscription_codes).toHaveLength(1);
    const code = String(state.tables.subscription_codes[0]!["code"]);
    expect(code).toMatch(/^COOL-PRO-/);
    expect(state.tables.subscription_codes[0]).toMatchObject({
      plan: "pro",
      months: 3,
      active: true,
      max_uses: 1,
    });
    expect(state.tables.gift_card_orders[0]).toMatchObject({
      id: "gco-sub-1",
      status: "delivered",
      code,
      redemption_url: "/redeem",
    });
    if (res.ok) {
      expect((res.purchase["metadata"] as Row)["generatedCode"]).toBe(code);
    }
    expect(String(state.tables.notifications[0]?.["text"])).toContain(code);
  });

  it("unlocks Retailer / Visa Gift Card in gift_card_orders and creates order row if missing", async () => {
    const pp = seedPending({
      id: "pp-gift",
      item_type: "gift",
      item_id: "visa:25:friend@example.com",
      item_label: "Visa Gift Card ($25)",
      amount: 25,
      amount_cents: 2500,
      metadata: {
        cardId: "visa",
        amount: 25,
        recipientEmail: "friend@example.com",
      },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(true);
    expect(state.tables.gift_card_orders).toHaveLength(1);
    expect(state.tables.gift_card_orders[0]).toMatchObject({
      user_id: "buyer-1",
      card_id: "visa",
      status: "delivered",
      recipient_email: "friend@example.com",
    });
  });

  it("reverts pending_purchases back to pending if the unlock DB write fails", async () => {
    state.tableErrorHook = (op, table) => {
      if (op === "insert" && table === "creator_memberships") {
        return { code: "42501", message: "permission denied" };
      }
      return null;
    };

    const pp = seedPending({
      id: "pp-fail",
      item_type: "creator_membership",
      item_id: "creator-1",
      metadata: { creatorId: "creator-1" },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "approve" } });
    expect(res.ok).toBe(false);
    expect(state.tables.pending_purchases[0]).toMatchObject({
      id: "pp-fail",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
    });
  });

  it("declining marks linked orders failed/rejected and notifies buyer Payment not found", async () => {
    state.tables.gift_card_orders.push({
      id: "gco-dec",
      user_id: "buyer-1",
      card_id: "visa",
      card_name: "Visa",
      amount_cents: 2500,
      recipient_email: "a@b.com",
      status: "pending",
    });
    const pp = seedPending({
      id: "pp-dec",
      item_type: "gift",
      item_id: "visa:25:a@b.com",
      item_label: "Visa Gift Card ($25)",
      amount: 25,
      amount_cents: 2500,
      metadata: { giftCardOrderId: "gco-dec" },
    });

    const res = await reviewFn({ data: { purchaseId: String(pp["id"]), action: "decline" } });
    expect(res.ok).toBe(true);
    expect(state.tables.gift_card_orders[0]!["status"]).toBe("failed");
    expect(String(state.tables.notifications[0]?.["text"])).toContain("Payment not found");
  });

  it("deduplicates approval toasts per purchase ID via claimApprovedNotification", () => {
    expect(claimApprovedNotification("pp-unique-1")).toBe(true);
    expect(claimApprovedNotification("pp-unique-1")).toBe(false);
    expect(claimApprovedNotification("pp-unique-2")).toBe(true);
  });
});
