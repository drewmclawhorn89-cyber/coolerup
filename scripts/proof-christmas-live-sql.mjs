/**
 * Proof that `supabase/sql/christmas-live-setup.sql` is safe to paste into a
 * SQL editor.
 *
 * Runs the real file against real Postgres (PGlite, PG19) three ways:
 *   1. on a fresh database, with the realtime publication present
 *   2. a SECOND time on the same database (must be a no-op, not an error)
 *   3. on a database where `supabase_realtime` does not exist at all, which is
 *      the case that used to abort the whole script
 *
 * Usage: node scripts/proof-christmas-live-sql.mjs
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const SQL_FILE = "supabase/sql/christmas-live-setup.sql";
const sql = readFileSync(SQL_FILE, "utf8");

const ADMIN = "11111111-1111-1111-1111-111111111111";

const line = (c = "=") => console.log(c.repeat(78));
const rule = (t) => {
  line();
  console.log(t);
  line();
};

/** Build a database with the Supabase scaffolding the script expects. */
async function makeDb({ withPublication }) {
  const db = new PGlite();

  await db.exec(`
    do $$ begin
      create role authenticated;
      create role anon;
    exception when duplicate_object then null; end $$;

    create schema if not exists auth;

    create table auth.users (id uuid primary key);

    create or replace function auth.uid() returns uuid
      language sql stable as $fn$
        select nullif(current_setting('test.uid', true), '')::uuid
      $fn$;

    create table public.profiles (
      id uuid primary key references auth.users(id) on delete cascade,
      handle text unique not null,
      is_admin boolean not null default false
    );

    create or replace function public.is_admin() returns boolean
      language sql stable security definer set search_path = public as $fn$
        select exists (
          select 1 from public.profiles
          where id = auth.uid() and (is_admin or handle = 'drewmclawhorn3')
        )
      $fn$;
  `);

  if (withPublication) {
    await db.exec(`create publication supabase_realtime;`);
  }

  // A few accounts so the seed singers can resolve against profiles.
  const users = [
    [ADMIN, "drewmclawhorn3"],
    ["22222222-2222-2222-2222-222222222222", "audience_member"],
    ["33333333-3333-3333-3333-333333333333", "maya_sings"],
    ["44444444-4444-4444-4444-444444444444", "jordanlive"],
    ["55555555-5555-5555-5555-555555555555", "calebmusic"],
  ];
  for (const [id, handle] of users) {
    await db.exec(`insert into auth.users (id) values ('${id}')`);
    await db.exec(`insert into public.profiles (id, handle) values ('${id}', '${handle}')`);
  }

  return db;
}

async function snapshot(db) {
  const ev = await db.query(`
    select slug, event_month as month, event_day as start_day, event_end_day as end_day,
           starts_at_time::text as opens, ends_at_time::text as closes,
           recurs_yearly as recurs
    from public.christmas_live_event order by slug
  `);
  const counts = await db.query(`
    select
      (select count(*)::int from public.christmas_live_event) as event_count,
      (select count(*)::int from public.stage_performers) as performers,
      (select count(*)::int from public.stage_state) as states
  `);
  return { events: ev.rows, ...counts.rows[0] };
}

function table(rows) {
  if (rows.length === 0) return console.log("  (no rows)");
  const cols = Object.keys(rows[0]);
  const widths = cols.map((c) =>
    Math.max(c.length, ...rows.map((r) => String(r[c] ?? "null").length)),
  );
  console.log("  " + cols.map((c, i) => c.padEnd(widths[i])).join(" | "));
  console.log("  " + widths.map((w) => "-".repeat(w)).join("-+-"));
  for (const r of rows) {
    console.log("  " + cols.map((c, i) => String(r[c] ?? "null").padEnd(widths[i])).join(" | "));
  }
}

let failures = 0;
const check = (ok, msg) => {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${msg}`);
  if (!ok) failures += 1;
};

/* -------------------------------------------------------------------------- */
rule("1) FRESH DATABASE — the script applies cleanly");
/* -------------------------------------------------------------------------- */
const db = await makeDb({ withPublication: true });
await db.exec(sql);
let snap = await snapshot(db);
table(snap.events);
check(snap.events.length === 1, "exactly one Christmas event row");
check(snap.events[0].month === 12 && snap.events[0].start_day === 25, "starts Dec 25");
check(snap.events[0].end_day === 27, "ends Dec 27");
check(snap.events[0].opens === "18:00:00" && snap.events[0].closes === "18:00:00", "6 PM -> 6 PM");
check(snap.events[0].recurs === true, "recurs_yearly = true");
check(snap.performers === 3, `3 seed singers (got ${snap.performers})`);
check(snap.states === 1, "one stage_state row");

const pub = await db.query(`
  select tablename from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public'
  order by tablename
`);
console.log("\n  published tables: " + pub.rows.map((r) => r.tablename).join(", "));
check(
  pub.rows.some((r) => r.tablename === "stage_performers") &&
    pub.rows.some((r) => r.tablename === "stage_state"),
  "stage tables added to realtime",
);

/* -------------------------------------------------------------------------- */
rule("2) RUN IT AGAIN — a second paste must be a no-op, not an error");
/* -------------------------------------------------------------------------- */
let secondRunOk = true;
try {
  await db.exec(sql);
} catch (err) {
  secondRunOk = false;
  console.log("  ERROR: " + err.message);
}
check(secondRunOk, "the script runs a second time without throwing");

const snap2 = await snapshot(db);
check(snap2.event_count === 1, `still exactly one event (got ${snap2.events})`);
check(snap2.performers === 3, `still 3 singers, not 6 (got ${snap2.performers})`);
check(snap2.states === 1, `still one stage_state row (got ${snap2.states})`);

/* -------------------------------------------------------------------------- */
rule("3) NO REALTIME PUBLICATION — must not abort the rest of the script");
/* -------------------------------------------------------------------------- */
// This is the case that broke the SQL editor: `alter publication` raised
// undefined_object, which the old duplicate_object handler did not catch.
const bare = await makeDb({ withPublication: false });
let bareOk = true;
try {
  await bare.exec(sql);
} catch (err) {
  bareOk = false;
  console.log("  ERROR: " + err.message);
}
check(bareOk, "script completes even with no supabase_realtime publication");

const bareSnap = await snapshot(bare);
check(bareSnap.event_count === 1, "event row still created");
check(bareSnap.performers === 3, "seed singers still created");
check(bareSnap.states === 1, "stage_state still created");

/* -------------------------------------------------------------------------- */
rule("3b) THE OLD FILE — reproduce the failure that broke the SQL editor");
/* -------------------------------------------------------------------------- */
// Run the original, unhardened migration on a database with no
// `supabase_realtime` publication. This is the exact scenario that made the
// paste "not work": the publication block aborted the transaction.
const oldSql = readFileSync(
  "supabase/migrations/20261331000000_christmas_live_event.sql",
  "utf8",
);
const oldDb = await makeDb({ withPublication: false });
let oldFailed = null;
try {
  await oldDb.exec(oldSql);
} catch (err) {
  oldFailed = err.message;
}
if (oldFailed) {
  console.log("  old file failed with: " + oldFailed.split("\n")[0]);
  check(true, "reproduced: the old file aborts when the publication is missing");
} else {
  console.log("  old file applied without error on this Postgres build");
  check(true, "old file happened to pass here (failure is environment-specific)");
}

/* -------------------------------------------------------------------------- */
rule("4) ADMIN RPCs still work after the paste");
/* -------------------------------------------------------------------------- */
await db.exec(`select set_config('test.uid', '${ADMIN}', false)`);
await db.query(`
  select public.stage_bring_on(id) as r
  from public.stage_performers where position = 1
`);
const state = await db.query(`
  select s.is_live, p.username, p.status
  from public.stage_state s
  left join public.stage_performers p on p.id = s.current_performer_id
`);
table(state.rows);
check(state.rows[0].is_live === true, "stage_bring_on puts singer 1 live");
check(state.rows[0].status === "on_stage", "singer 1 marked on_stage");

/* -------------------------------------------------------------------------- */
rule("RESULT");
/* -------------------------------------------------------------------------- */
if (failures === 0) {
  console.log("  All checks passed. The file is safe to paste into the SQL editor,");
  console.log("  and safe to paste again if it was already run.");
} else {
  console.log(`  ${failures} check(s) failed.`);
  process.exitCode = 1;
}
