import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const ownerUid = "11111111-1111-4111-8111-111111111111";
const uid = ownerUid;
const regularUid = "22222222-2222-4222-8222-222222222222";
const otherAdminUid = "33333333-3333-4333-8333-333333333333";

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table public.test_session(uid uuid);
    insert into public.test_session(uid) values ('${ownerUid}');
    create function auth.uid() returns uuid language sql stable as $$ select uid from public.test_session limit 1 $$;
    create table public.test_roles(user_id uuid, role text);
    insert into public.test_roles(user_id, role) values
      ('${ownerUid}', 'admin'),
      ('${otherAdminUid}', 'admin');
    create function public.has_role(_uid uuid, _role text) returns boolean language sql stable as $$
      select exists (select 1 from public.test_roles where user_id = _uid and role = _role)
    $$;
    create function public.id_check_started_at() returns timestamptz language sql as $$ select '2026-12-10'::timestamptz $$;
    create table public.bot_accounts(user_id uuid);
    create table public.age_verifications(user_id uuid, status text, id_date_of_birth date, submitted_at timestamptz);
    create table public.profiles(id uuid primary key, handle text, birthday date);
    insert into public.profiles(id, handle) values
      ('${ownerUid}', 'drewmclawhorn3'),
      ('${regularUid}', 'regularuser'),
      ('${otherAdminUid}', 'otheradmin');
    create function public.is_owner_uid(_uid uuid) returns boolean language sql stable as $$
      select exists (
        select 1 from public.profiles p
        where p.id = _uid and lower(btrim(coalesce(p.handle, ''))) = 'drewmclawhorn3'
      )
    $$;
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
  // 0055 adds @drewmclawhorn3-only Test As Country override.
  await db.exec(readFileSync("drizzle/migrations/0055_owner_country_test_mode.sql", "utf8"));
}, 60_000);
afterAll(async () => {
  await db.close();
});

async function access(country: string | null, targetUid: string = regularUid) {
  await db.query("delete from public.account_access_regions where user_id = $1", [targetUid]);
  if (country)
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,$2)",
      [targetUid, country],
    );
  return (
    await db.query<{ required: boolean; allowed: boolean }>(
      "select public.account_id_required($1) as required, public.account_id_approved($1) as allowed",
      [targetUid],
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
      [regularUid],
    );
    expect(await access("GB")).toEqual({ required: true, allowed: false });
  });
  it("does not allow authenticated callers to write a fake country", async () => {
    await db.exec("set role authenticated");
    try {
      await expect(
        db.query(
          "insert into public.account_access_regions(user_id,country_code) values($1,'US')",
          [regularUid],
        ),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
  });
  it("reports whether the check applies through my_account_access", async () => {
    await db.query("update public.test_session set uid = $1", [regularUid]);
    try {
      await db.query("delete from public.account_access_regions where user_id = $1", [regularUid]);
      await db.query(
        "insert into public.account_access_regions(user_id,country_code) values($1,'GB')",
        [regularUid],
      );
      const gb = await db.query<{ id_required: boolean }>(
        "select id_required from public.my_account_access()",
      );
      expect(gb.rows[0]?.id_required).toBe(true);

      await db.query(
        "update public.account_access_regions set country_code = 'US' where user_id = $1",
        [regularUid],
      );
      const us = await db.query<{ id_required: boolean }>(
        "select id_required from public.my_account_access()",
      );
      expect(us.rows[0]?.id_required).toBe(false);
    } finally {
      await db.query("update public.test_session set uid = $1", [ownerUid]);
    }
  });

  it("allows 13+ signup birthdays outside the UK while keeping the UK at 16+", async () => {
    await db.query("delete from public.profiles where id = $1", [regularUid]);
    await db.query("delete from public.account_access_regions where user_id = $1", [regularUid]);

    // Outside UK (US): 12 is rejected, 14 is allowed
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,'US')",
      [regularUid],
    );
    await expect(
      db.query(
        "insert into public.profiles(id, handle, birthday) values($1, 'regularuser', (current_date - interval '12 years')::date)",
        [regularUid],
      ),
    ).rejects.toThrow(/at least 13/);

    await db.query(
      "insert into public.profiles(id, handle, birthday) values($1, 'regularuser', (current_date - interval '14 years')::date)",
      [regularUid],
    );

    // Inside UK (GB): 15 is rejected, 16 is allowed
    await db.query(
      "update public.account_access_regions set country_code = 'GB' where user_id = $1",
      [regularUid],
    );
    await expect(
      db.query(
        "update public.profiles set birthday = (current_date - interval '15 years')::date where id = $1",
        [regularUid],
      ),
    ).rejects.toThrow(/at least 16/);

    await db.query(
      "update public.profiles set birthday = (current_date - interval '16 years')::date where id = $1",
      [regularUid],
    );
  });

  it("lets @drewmclawhorn3 test as UK/US/Everywhere/Off without affecting other users", async () => {
    await db.query("delete from public.country_test_mode");
    await db.query("delete from public.account_access_regions where user_id in ($1, $2)", [
      ownerUid,
      regularUid,
    ]);
    await db.query(
      "insert into public.account_access_regions(user_id,country_code) values($1,'US'), ($2,'US')",
      [ownerUid, regularUid],
    );

    // Non-owner regular user and non-owner admin cannot enable test mode
    await db.query("update public.test_session set uid = $1", [regularUid]);
    await expect(db.query("select public.set_owner_country_test_mode('uk')")).rejects.toThrow(
      /Owner admin access required/,
    );
    await db.query("update public.test_session set uid = $1", [otherAdminUid]);
    await expect(db.query("select public.set_owner_country_test_mode('uk')")).rejects.toThrow(
      /Owner admin access required/,
    );

    // Owner (@drewmclawhorn3) sets Test As Country = uk while real IP is US
    await db.query("update public.test_session set uid = $1", [ownerUid]);
    await db.query("select public.set_owner_country_test_mode('uk')");

    const ownerUk = await db.query<{ country: string | null; required: boolean; mode: string }>(
      "select public.effective_account_country($1) as country, public.account_id_required($1) as required, public.my_country_test_mode() as mode",
      [ownerUid],
    );
    expect(ownerUk.rows[0]).toEqual({ country: "GB", required: true, mode: "uk" });

    // Owner signup trigger obeys the simulated GB region (16+), while regular US user stays 13+
    await expect(
      db.query(
        "update public.profiles set birthday = (current_date - interval '15 years')::date where id = $1",
        [ownerUid],
      ),
    ).rejects.toThrow(/at least 16/);

    const regWhileOwnerTests = await db.query<{ country: string | null; required: boolean }>(
      "select public.effective_account_country($1) as country, public.account_id_required($1) as required",
      [regularUid],
    );
    expect(regWhileOwnerTests.rows[0]).toEqual({ country: "US", required: false });

    // Owner switches to US and Everywhere even if real IP in DB was GB
    await db.query(
      "update public.account_access_regions set country_code = 'GB' where user_id = $1",
      [ownerUid],
    );
    await db.query("select public.set_owner_country_test_mode('us')");
    expect(
      (
        await db.query<{ country: string | null; required: boolean }>(
          "select public.effective_account_country($1) as country, public.account_id_required($1) as required",
          [ownerUid],
        )
      ).rows[0],
    ).toEqual({ country: "US", required: false });

    await db.query("select public.set_owner_country_test_mode('everywhere')");
    expect(
      (
        await db.query<{ country: string | null; required: boolean }>(
          "select public.effective_account_country($1) as country, public.account_id_required($1) as required",
          [ownerUid],
        )
      ).rows[0],
    ).toEqual({ country: null, required: false });

    // Turning Test Mode Off restores real IP ('GB' above)
    await db.query("select public.set_owner_country_test_mode('off')");
    expect(
      (
        await db.query<{ country: string | null; required: boolean; mode: string }>(
          "select public.effective_account_country($1) as country, public.account_id_required($1) as required, public.my_country_test_mode() as mode",
          [ownerUid],
        )
      ).rows[0],
    ).toEqual({ country: "GB", required: true, mode: "off" });
  });
});
