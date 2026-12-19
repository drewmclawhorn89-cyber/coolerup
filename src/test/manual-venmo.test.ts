import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { venmoPurchaseDetails } from "@/lib/manualVenmo";

describe("Venmo purchase catalogue", () => {
  it("does not offer unknown or grant-only plans", () => {
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "all" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "plan", planId: "fake" })).toBeNull();
  });
  it("does not bypass creator membership or paid video payment gates", () => {
    expect(venmoPurchaseDetails({ purpose: "membership", creatorId: "creator" })).toBeNull();
    expect(venmoPurchaseDetails({ purpose: "video", videoId: "video", kind: "full" })).toBeNull();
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
  });
  afterAll(async () => {
    await db.close();
  });
  async function seed(
    type = "plus",
    cents = 200,
    metadata = '{"method":"venmo","submitted":true}',
  ) {
    await db.exec(
      "TRUNCATE pending_purchases,user_subscriptions,user_coins; SET test.is_admin='yes';",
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
    ["plus", 2400],
    ["pro", 4800],
    ["vip", 7200],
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
    await seed("plus", 200, '{"method":"venmo","submitted":true,"billing":"yearly"}');
    await db.query("UPDATE pending_purchases SET item_id='plus:yearly' WHERE id=$1", [order]);
    await expect(db.query("SELECT review_manual_venmo_purchase($1,true)", [order])).rejects.toThrow(
      "Order price mismatch",
    );
  });
});
