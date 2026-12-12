import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const uid = "11111111-1111-4111-8111-111111111111";

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select '${uid}'::uuid $$;
    create function public.has_role(uuid, text) returns boolean language sql as $$ select false $$;
    create function public.id_check_started_at() returns timestamptz language sql as $$ select '2026-12-10'::timestamptz $$;
    create table public.bot_accounts(user_id uuid);
    create table public.age_verifications(user_id uuid, status text, id_date_of_birth date, submitted_at timestamptz);
    create table public.profiles(id uuid primary key, birthday date);
  `);
  await db.exec(readFileSync("drizzle/migrations/0047_uk_only_account_id_check.sql", "utf8"));
  await db.exec(
    readFileSync("drizzle/migrations/0048_require_account_id_only_for_confirmed_uk.sql", "utf8"),
  );
  await db.exec(readFileSync("drizzle/migrations/0049_worldwide_account_id_check.sql", "utf8"));
  // 0052 puts the 16+ check back to UK-only and adds id_required to the read.
  await db.exec(readFileSync("drizzle/migrations/0052_uk_only_16_plus_account_check.sql", "utf8"));
  // 0054 allows 13+ signup worldwide while keeping the UK at 16+.
  await db.exec(readFileSync("drizzle/migrations/0054_signup_age_13_uk_16.sql", "utf8"));
}, 60_000);
afterAll(async () => {
  await db.close();
});

async function access(country: string | null) {
  await db.query("delete from public.account_access_regions where user_id = $1", [uid]);
  if (country)
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,$2)",
      [uid, country],
    );
  return (
    await db.query<{ required: boolean; allowed: boolean }>(
      "select public.account_id_required($1) as required, public.account_id_approved($1) as allowed",
      [uid],
    )
  ).rows[0];
}

describe("database-enforced UK-only 16+ account ID check", () => {
  it("blocks an unapproved UK account", async () => {
    expect(await access("GB")).toEqual({ required: true, allowed: false });
  });
  it("does not require the check for an unapproved US account", async () => {
    expect(await access("US")).toEqual({ required: false, allowed: true });
  });
  it("does not require the check for an unapproved Irish account", async () => {
    expect(await access("IE")).toEqual({ required: false, allowed: true });
  });
  it("does not require the check when no location is recorded", async () => {
    expect(await access(null)).toEqual({ required: false, allowed: true });
  });
  it("still requires the check once the account is seen in GB", async () => {
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,'US') on conflict (user_id) do update set country_code = 'US'",
      [uid],
    );
    expect(await access("GB")).toEqual({ required: true, allowed: false });
  });
  it("does not allow authenticated callers to write a fake country", async () => {
    await db.exec("set role authenticated");
    try {
      await expect(
        db.query(
          "insert into public.account_access_regions(user_id,country_code) values($1,'US')",
          [uid],
        ),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
  });
  it("reports whether the check applies through my_account_access", async () => {
    await db.query("delete from public.account_access_regions where user_id = $1", [uid]);
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,'GB')",
      [uid],
    );
    const gb = await db.query<{ id_required: boolean }>(
      "select id_required from public.my_account_access()",
    );
    expect(gb.rows[0]?.id_required).toBe(true);

    await db.query(
      "update public.account_access_regions set country_code = 'US' where user_id = $1",
      [uid],
    );
    const us = await db.query<{ id_required: boolean }>(
      "select id_required from public.my_account_access()",
    );
    expect(us.rows[0]?.id_required).toBe(false);
  });

  it("allows 13+ signup birthdays outside the UK while keeping the UK at 16+", async () => {
    await db.query("delete from public.profiles where id = $1", [uid]);
    await db.query("delete from public.account_access_regions where user_id = $1", [uid]);

    // Outside UK (US): 12 is rejected, 14 is allowed
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,'US')",
      [uid],
    );
    await expect(
      db.query(
        "insert into public.profiles(id, birthday) values($1, (current_date - interval '12 years')::date)",
        [uid],
      ),
    ).rejects.toThrow(/at least 13/);

    await db.query(
      "insert into public.profiles(id, birthday) values($1, (current_date - interval '14 years')::date)",
      [uid],
    );

    // Inside UK (GB): 14 is rejected, 16 is allowed
    await db.query(
      "update public.account_access_regions set country_code = 'GB' where user_id = $1",
      [uid],
    );
    await expect(
      db.query(
        "update public.profiles set birthday = (current_date - interval '15 years')::date where id = $1",
        [uid],
      ),
    ).rejects.toThrow(/at least 16/);

    await db.query(
      "update public.profiles set birthday = (current_date - interval '16 years')::date where id = $1",
      [uid],
    );
  });
});
