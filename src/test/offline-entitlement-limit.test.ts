import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

describe("account offline allowance", () => {
  const db = new PGlite();
  beforeAll(async () => {
    await db.exec(`CREATE SCHEMA auth;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-4000-8000-000000000001'::uuid $$;
      CREATE FUNCTION public.has_role(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE TABLE user_subscriptions(user_id uuid,plan_id text,status text,expires_at timestamptz);
      CREATE TABLE subscription_trials(user_id uuid,plan_id text,expires_at timestamptz);
      CREATE TABLE redeemed_codes(user_id uuid,code text,cancelled_at timestamptz,redeemed_at timestamptz);
      CREATE TABLE subscription_codes(code text,plan text,months int);
      CREATE TABLE subscriptions(user_id uuid,plan text,status text,is_lifetime boolean);`);
    await db.exec(readFileSync("drizzle/migrations/0037_plus_offline_video_limit.sql", "utf8"));
    await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
    await db.exec(readFileSync("drizzle/migrations/0038_plus_offline_music_allowance.sql", "utf8"));
    await db.exec(readFileSync("drizzle/migrations/0039_pro_offline_music_50.sql", "utf8"));
    await db.exec(readFileSync("drizzle/migrations/0040_vip_unlimited_offline_videos.sql", "utf8"));
  });
  afterAll(async () => { await db.close(); });
  async function allowance() {
    return (await db.query<{ allowance: { video: boolean; music: boolean; music_limit: number; video_limit: number } }>("SELECT my_offline_entitlement() allowance")).rows[0]?.allowance;
  }
  it("returns 20 for a paid Plus account", async () => {
    await db.exec("INSERT INTO user_subscriptions VALUES(auth.uid(),'plus','active',now()+interval '30 days');");
    expect(await allowance()).toEqual({ video:true, music:true, video_limit:20, music_limit:20 });
  });
  it("returns 20 for a Plus free trial and refuses an expired trial", async () => {
    await db.exec("TRUNCATE user_subscriptions; INSERT INTO subscription_trials VALUES(auth.uid(),'plus',now()+interval '365 days');");
    expect((await allowance())?.video_limit).toBe(20);
    expect((await allowance())?.video).toBe(true);
    expect((await allowance())?.music).toBe(true);
    expect((await allowance())?.music_limit).toBe(20);
    await db.exec("UPDATE subscription_trials SET expires_at=now()-interval '1 day';");
    expect((await allowance())?.video).toBe(false);
    expect((await allowance())?.music).toBe(false);
  });
  it("keeps a higher active plan at 50 despite a lower-tier trial", async () => {
    await db.exec("UPDATE subscription_trials SET expires_at=now()+interval '1 day'; INSERT INTO user_subscriptions VALUES(auth.uid(),'pro','active',now()+interval '30 days');");
    expect((await allowance())?.video_limit).toBe(50);
    expect((await allowance())?.music_limit).toBe(50);
  });
  it("gives a paid Pro account 50 offline songs", async () => {
    await db.exec("TRUNCATE subscription_trials, user_subscriptions; INSERT INTO user_subscriptions VALUES(auth.uid(),'pro','active',now()+interval '30 days');");
    expect((await allowance())?.music_limit).toBe(50);
    expect((await allowance())?.music).toBe(true);
  });
  it("gives a Pro trial 50 offline songs", async () => {
    await db.exec("TRUNCATE subscription_trials, user_subscriptions; INSERT INTO subscription_trials VALUES(auth.uid(),'pro',now()+interval '365 days');");
    expect((await allowance())?.music_limit).toBe(50);
    expect((await allowance())?.music).toBe(true);
  });
  it("removes the video count cap for paid VIP", async () => {
    await db.exec("TRUNCATE subscription_trials, user_subscriptions; INSERT INTO user_subscriptions VALUES(auth.uid(),'vip','active',now()+interval '30 days');");
    expect((await allowance())?.video_limit).toBe(2147483647);
    expect((await allowance())?.video).toBe(true);
  });
  it("removes the video count cap for VIP trials", async () => {
    await db.exec("TRUNCATE subscription_trials, user_subscriptions; INSERT INTO subscription_trials VALUES(auth.uid(),'vip',now()+interval '365 days');");
    expect((await allowance())?.video_limit).toBe(2147483647);
    expect((await allowance())?.video).toBe(true);
  });
});