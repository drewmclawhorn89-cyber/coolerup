import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { venmoPurchaseDetails, manualVenmoPayUrl } from "@/lib/manualVenmo";

describe("Venmo purchase catalogue", () => {
  it("does not offer unknown or grant-only plans", () => {
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "all" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "fake" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "4k" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "8k" })).toBeNull();
  });
  it("does not bypass creator membership or paid video payment gates", () => {
    expect(venmoPurchaseDetails({ purpose: "membership", creatorId: "creator" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "video", videoId: "video", kind: "full" })).toBeNull();
  });
});

describe("Venmo universal payment links", () => {
  it("prefills the configured recipient, exact amount and account-linked order reference", () => {
    const url = new URL(
      manualVenmoPayUrl({
        id: "order-fixture",
        user_id: "buyer-fixture",
        item_label: "Gift card",
        amount_cents: 2499,
        status: "pending",
        metadata: { recipient: "Configured-Handle" },
      }),
    );
    expect(url.origin + url.pathname).toBe("https://venmo.com/Configured-Handle");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      txn: "pay",
      amount: "24.99",
      note: "Coolerup order order-fixture",
    });
    expect(url.searchParams.get("note")).not.toContain("buyer-fixture");
  });
  it("supports fixed-price gift catalogues and validates recipient email", () => {
    expect(
      venmoPurchaseDetails({
        purpose: "subscription_gift",
        planId: "pro",
        months: 3,
        recipientEmail: "fixture@example.test",
      }),
    ).toMatchObject({ itemType: "subscription_gift", cents: 3000 });
    expect(
      venmoPurchaseDetails({
        purpose: "subscription_gift",
        planId: "vip",
        months: 2,
        recipientEmail: "fixture@example.test",
      }),
    ).toBeNull();
    expect(
      venmoPurchaseDetails({
        purpose: "subscription_gift",
        planId: "vip",
        months: 1,
        recipientEmail: "bad",
      }),
    ).toBeNull();
  });
});

describe("atomic manual Venmo approval", () => {
  const db = new PGlite();
  const buyer = "00000000-0000-4000-8000-000000000001";
  const order = "00000000-0000-4000-8000-000000000002";
  beforeAll(async () => {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${buyer}'::uuid $$;
      CREATE FUNCTION public.has_role(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.is_admin',true) = 'yes' $$;
      CREATE TABLE public.pending_purchases(id uuid PRIMARY KEY,user_id uuid,item_type text,item_id text,amount_cents int,status text,metadata jsonb,reviewed_by uuid,reviewed_at timestamptz,updated_at timestamptz);
      CREATE TABLE public.user_subscriptions(user_id uuid,plan_id text,plan_name text,status text,started_at timestamptz,expires_at timestamptz,auto_renew boolean,source text,updated_at timestamptz,UNIQUE(user_id,plan_id));
      CREATE TABLE public.user_coins(user_id uuid PRIMARY KEY,balance int,updated_at timestamptz);`);
    await db.exec(
      readFileSync("drizzle/migrations/0035_review_manual_venmo_purchases.sql", "utf8"),
    );
    await db.exec(readFileSync("drizzle/migrations/0036_unlock_approved_venmo_orders.sql", "utf8"));
    await db.exec(readFileSync("drizzle/migrations/0041_yearly_app_subscriptions.sql", "utf8"));
    await db.exec(`CREATE FUNCTION public.claim_free_subscription(text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
      INSERT INTO public.user_subscriptions(user_id,plan_id,status,auto_renew,source)
      VALUES('${buyer}','vip','active',false,'free');`);
    const migration = readFileSync(
      "drizzle/migrations/0064_restore_paid_app_subscriptions.sql",
      "utf8",
    );
    expect(
      readFileSync("supabase/migrations/20261350000000_restore_paid_app_subscriptions.sql", "utf8"),
    ).toBe(migration);
    await db.exec(migration);
    await db.exec(`CREATE TABLE videos(id uuid PRIMARY KEY,is_paid boolean,price_cents int,user_id uuid);
      CREATE TABLE full_videos(LIKE videos INCLUDING ALL);
      CREATE TABLE video_purchases(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),video_id uuid,kind text,buyer_id uuid,creator_id uuid,
        amount_cents int,creator_cents int,platform_cents int,paid_with text CHECK(paid_with IN ('coins','card')),coins_spent int,UNIQUE(video_id,kind,buyer_id));
      ALTER TABLE user_coins ADD COLUMN diamonds int DEFAULT 0;
      ALTER TABLE user_coins ADD COLUMN total_earned int DEFAULT 0;
      CREATE FUNCTION paid_video_split(integer) RETURNS TABLE(creator_cents int,platform_cents int) LANGUAGE sql AS $$ SELECT floor($1*.8)::int,$1-floor($1*.8)::int $$;
      CREATE TABLE subscription_codes(code text PRIMARY KEY,plan text,months int,max_uses int,created_by text,active boolean);
      CREATE TABLE gift_card_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,card_id text,card_name text,amount_cents int,recipient_email text,status text,code text,payment_intent_id text);`);
    const venmoMigration = readFileSync("drizzle/migrations/0065_venmo_all_payments.sql", "utf8");
    expect(readFileSync("supabase/migrations/20261351000000_venmo_all_payments.sql", "utf8")).toBe(
      venmoMigration,
    );
    await db.exec(venmoMigration);
    const pricingMigration = readFileSync(
      "drizzle/migrations/0066_update_app_subscription_prices.sql",
      "utf8",
    );
    expect(
      readFileSync("supabase/migrations/20261352000000_update_app_subscription_prices.sql", "utf8"),
    ).toBe(pricingMigration);
    await db.exec(pricingMigration);
    const weekendMigration = readFileSync(
      "drizzle/migrations/0069_weekend_subscription_sale.sql",
      "utf8",
    );
    expect(
      readFileSync("supabase/migrations/20261355000000_weekend_subscription_sale.sql", "utf8"),
    ).toBe(weekendMigration);
    await db.exec(weekendMigration);
  });
  afterAll(async () => {
    await db.close();
  });
  async function seed(
    type = "plus",
    cents = 500,
    metadata = '{"method":"venmo","submitted":true}',
  ) {
    await db.exec(
      "TRUNCATE pending_purchases,user_subscriptions,user_coins,subscription_codes,gift_card_orders,videos,full_videos,video_purchases; SET test.is_admin='yes';",
    );
    await db.query(
      "INSERT INTO pending_purchases(id,user_id,item_type,item_id,amount_cents,status,metadata) VALUES($1,$2,$3,$3,$4,'pending',$5)",
      [order, buyer, type, cents, metadata],
    );
  }
  it("stops new follower claims without changing prior access", async () => {
    expect(
      (await db.query("SELECT to_regprocedure('public.claim_free_subscription(text)') AS rpc"))
        .rows,
    ).toEqual([{ rpc: null }]);
    expect(
      (await db.query("SELECT plan_id,status,source,auto_renew FROM user_subscriptions")).rows,
    ).toEqual([{ plan_id: "vip", status: "active", source: "free", auto_renew: false }]);
  });
  it("does not cancel an unrelated Ultra HD add-on when approving a base plan", async () => {
    await seed();
    await db.query(
      "INSERT INTO user_subscriptions(user_id,plan_id,status) VALUES($1,'8k','active')",
      [buyer],
    );
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect(
      (await db.query("SELECT status FROM user_subscriptions WHERE plan_id='8k'")).rows,
    ).toEqual([{ status: "active" }]);
  });
  it("keeps pending orders locked and requires an admin", async () => {
    await seed();
    expect((await db.query("SELECT * FROM user_subscriptions")).rows).toHaveLength(0);
    await db.exec("SET test.is_admin='no';");
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Admins only",
    );
    expect((await db.query("SELECT * FROM user_subscriptions")).rows).toHaveLength(0);
  });
  it("grants a 30-day plan without automatic renewal only once", async () => {
    await seed();
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    const result = await db.query<{ plan_id: string; auto_renew: boolean; days: number }>(
      "SELECT plan_id,auto_renew,extract(epoch FROM (expires_at-started_at))/86400 AS days FROM user_subscriptions",
    );
    expect(result.rows[0]?.plan_id).toBe("plus");
    expect(result.rows[0]?.auto_renew).toBe(false);
    expect(Number(result.rows[0]?.days)).toBe(30);
    const before = (await db.query("SELECT expires_at FROM user_subscriptions")).rows;
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect((await db.query("SELECT expires_at FROM user_subscriptions")).rows).toEqual(before);
  });
  it("credits coins exactly once", async () => {
    await seed("coins", 499, '{"method":"venmo","submitted":true,"coins":350}');
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect(
      (await db.query<{ balance: number }>("SELECT balance FROM user_coins")).rows[0]?.balance,
    ).toBe(350);
  });
  it("declining never grants a purchase, even after a repeated approval", async () => {
    await seed();
    await db.query("SELECT review_manual_venmo_purchase($1,false)", [order]);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect((await db.query("SELECT * FROM user_subscriptions")).rows).toHaveLength(0);
  });
  it("refuses incorrect plan prices", async () => {
    await seed("vip", 200);
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Order price mismatch",
    );
  });
  it("grants access when an administrator approves directly in the order table", async () => {
    await seed();
    await db.query("UPDATE pending_purchases SET status='approved' WHERE id=$1", [order]);
    expect(
      (await db.query<{ status: string }>("SELECT status FROM user_subscriptions")).rows[0]?.status,
    ).toBe("active");
  });
  it("never restores a canceled plan when an already fulfilled order is edited", async () => {
    await seed();
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    await db.exec(
      "UPDATE user_subscriptions SET status='cancelled'; UPDATE pending_purchases SET updated_at=now();",
    );
    expect(
      (await db.query<{ status: string }>("SELECT status FROM user_subscriptions")).rows[0]?.status,
    ).toBe("cancelled");
  });
  it.each([
    ["plus", 6000],
    ["pro", 12000],
    ["vip", 18000],
  ] as const)("approving %s yearly grants 365 days for %i cents", async (plan, cents) => {
    await seed(plan, cents, '{"method":"venmo","submitted":true,"billing":"yearly"}');
    await db.query("UPDATE pending_purchases SET item_id=$1 WHERE id=$2", [
      `${plan}:yearly`,
      order,
    ]);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    const row = (
      await db.query<{ billing_interval: string; days: number }>(
        "SELECT billing_interval,extract(epoch FROM(expires_at-started_at))/86400 AS days FROM user_subscriptions",
      )
    ).rows[0];
    expect(row?.billing_interval).toBe("yearly");
    expect(Number(row?.days)).toBe(365);
    const before = (await db.query("SELECT expires_at FROM user_subscriptions")).rows;
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect((await db.query("SELECT expires_at FROM user_subscriptions")).rows).toEqual(before);
  });
  it("refuses a monthly-priced order claiming a yearly grant", async () => {
    await seed("plus", 500, '{"method":"venmo","submitted":true,"billing":"yearly"}');
    await db.query("UPDATE pending_purchases SET item_id='plus:yearly' WHERE id=$1", [order]);
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Order price mismatch",
    );
  });
  it("approves 70% off weekend-sale subscription orders and rejects forged discounts", async () => {
    await seed("plus", 150, '{"method":"venmo","submitted":true,"weekendSale":true}');
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect(
      (
        await db.query<{ status: string }>(
          "SELECT status FROM user_subscriptions WHERE plan_id='plus'",
        )
      ).rows,
    ).toEqual([{ status: "active" }]);

    await seed(
      "vip",
      5400,
      '{"method":"venmo","submitted":true,"billing":"yearly","weekendSale":true}',
    );
    await db.query("UPDATE pending_purchases SET item_id='vip:yearly' WHERE id=$1", [order]);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect(
      (
        await db.query<{ status: string }>(
          "SELECT status FROM user_subscriptions WHERE plan_id='vip'",
        )
      ).rows,
    ).toEqual([{ status: "active" }]);

    await seed("plus", 150, '{"method":"venmo","submitted":true}');
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Order price mismatch",
    );
  });
  it.each([
    ["4k", 199],
    ["8k", 299],
  ] as const)("settles historical %s orders without replacing a base plan", async (plan, cents) => {
    await seed(plan, cents);
    await db.query(
      "INSERT INTO user_subscriptions(user_id,plan_id,status) VALUES($1,'vip','active')",
      [buyer],
    );
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect(
      (
        await db.query(
          "SELECT plan_id FROM user_subscriptions WHERE status='active' ORDER BY plan_id",
        )
      ).rows,
    ).toEqual([{ plan_id: plan }, { plan_id: "vip" }]);
  });
  it("creates a redeemable single-use gift code only after review, exactly once", async () => {
    await seed(
      "subscription_gift",
      3000,
      JSON.stringify({
        method: "venmo",
        submitted: true,
        cardId: "coolerup-sub-pro",
        cardName: "Coolerup Pro Code (3 Months)",
        planId: "pro",
        months: 3,
        recipientEmail: "fixture@example.test",
      }),
    );
    expect((await db.query("SELECT * FROM subscription_codes")).rows).toHaveLength(0);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    const codes = (
      await db.query<{ code: string; plan: string; months: number; max_uses: number }>(
        "SELECT code,plan,months,max_uses FROM subscription_codes",
      )
    ).rows;
    expect(codes).toHaveLength(1);
    expect(codes[0]).toMatchObject({ plan: "pro", months: 3, max_uses: 1 });
    expect((await db.query("SELECT code,status FROM gift_card_orders")).rows).toEqual([
      { code: codes[0]?.["code"], status: "delivered" },
    ]);
  });
  it("queues retailer gift delivery after approval rather than claiming it was delivered", async () => {
    await seed(
      "giftcard",
      2500,
      JSON.stringify({
        method: "venmo",
        submitted: true,
        cardId: "fixture-retailer",
        cardName: "Fixture retailer",
        recipientEmail: "fixture@example.test",
      }),
    );
    await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
    expect((await db.query("SELECT status,code FROM gift_card_orders")).rows).toEqual([
      { status: "pending", code: null },
    ]);
  });
  it.each(["short", "full"])(
    "grants a %s video and creator revenue only after approval",
    async (kind) => {
      await seed(
        "video",
        199,
        JSON.stringify({ method: "venmo", submitted: true, videoId: order, kind }),
      );
      await db.query(
        `INSERT INTO ${kind === "full" ? "full_videos" : "videos"}(id,is_paid,price_cents,user_id) VALUES($1,true,199,$2)`,
        [order, "00000000-0000-4000-8000-000000000003"],
      );
      expect((await db.query("SELECT * FROM video_purchases")).rows).toHaveLength(0);
      await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
      await db.query("SELECT review_manual_venmo_purchase($1,true)", [order]);
      expect(
        (await db.query("SELECT kind,paid_with,creator_cents FROM video_purchases")).rows,
      ).toEqual([{ kind, paid_with: "venmo", creator_cents: 159 }]);
      expect(
        (await db.query("SELECT diamonds FROM user_coins WHERE user_id <> $1", [buyer])).rows,
      ).toEqual([{ diamonds: 159 }]);
    },
  );
  it("does not approve a paid video whose current server price changed", async () => {
    await seed(
      "video",
      199,
      JSON.stringify({ method: "venmo", submitted: true, videoId: order, kind: "full" }),
    );
    await db.query(
      "INSERT INTO full_videos(id,is_paid,price_cents,user_id) VALUES($1,true,299,$2)",
      [order, buyer],
    );
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Order price mismatch",
    );
    expect((await db.query("SELECT * FROM video_purchases")).rows).toHaveLength(0);
  });
  it("prevents browser roles from creating or approving forged orders directly", async () => {
    expect(
      (
        await db.query(
          "SELECT has_table_privilege('authenticated','pending_purchases','INSERT') AS allowed",
        )
      ).rows,
    ).toEqual([{ allowed: false }]);
    expect(
      (
        await db.query(
          "SELECT has_table_privilege('authenticated','pending_purchases','UPDATE') AS allowed",
        )
      ).rows,
    ).toEqual([{ allowed: false }]);
  });
});
