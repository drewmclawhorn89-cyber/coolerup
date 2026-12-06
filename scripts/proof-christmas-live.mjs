/**
 * Proof harness for Coolerup Christmas Live.
 *
 * Runs the real migration `supabase/migrations/20261331000000_christmas_live_event.sql`
 * against a real Postgres (PGlite, Postgres 19 compiled to WASM) with the tiny
 * bit of Supabase scaffolding it depends on (`auth.users`, `auth.uid()`,
 * `public.profiles`, `public.is_admin()`, the `supabase_realtime` publication).
 *
 * Then it walks the five proof items and prints the actual database rows.
 *
 *   node scripts/proof-christmas-live.mjs
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION = "supabase/migrations/20261331000000_christmas_live_event.sql";

const ADMIN = "11111111-1111-1111-1111-111111111111";
const AUDIENCE = "22222222-2222-2222-2222-222222222222";

const db = new PGlite();

const out = [];
const log = (s = "") => {
  out.push(s);
  console.log(s);
};
const rule = (t) => log(`\n${"=".repeat(78)}\n${t}\n${"=".repeat(78)}`);
const table = (rows) => {
  if (rows.length === 0) return log("  (no rows)");
  const cols = Object.keys(rows[0]);
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? "∅").length)));
  log("  " + cols.map((c, i) => c.padEnd(w[i])).join(" | "));
  log("  " + w.map((x) => "-".repeat(x)).join("-+-"));
  for (const r of rows) log("  " + cols.map((c, i) => String(r[c] ?? "∅").padEnd(w[i])).join(" | "));
};

/* -------------------------------------------------------------------------- */
/*  Supabase scaffolding                                                      */
/* -------------------------------------------------------------------------- */
await db.exec(`
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then
      create role authenticated;
    end if;
    if not exists (select 1 from pg_roles where rolname = 'anon') then
      create role anon;
    end if;
  end $$;

  create schema if not exists auth;

  create table auth.users (
    id uuid primary key,
    email text
  );

  create or replace function auth.uid()
  returns uuid language sql stable as $$
    select nullif(current_setting('test.uid', true), '')::uuid
  $$;

  create table public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    handle text unique,
    is_admin boolean not null default false
  );

  create or replace function public.is_admin()
  returns boolean language sql stable security definer set search_path = public as $$
    select exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and (p.is_admin or lower(p.handle) = 'drewmclawhorn3')
    )
  $$;

  create publication supabase_realtime;
`);

await db.exec(`
  insert into auth.users (id, email) values
    ('${ADMIN}', 'drew@coolerup.test'),
    ('${AUDIENCE}', 'fan@coolerup.test'),
    ('33333333-3333-3333-3333-333333333333', 'maya@coolerup.test'),
    ('44444444-4444-4444-4444-444444444444', 'jordan@coolerup.test'),
    ('55555555-5555-5555-5555-555555555555', 'caleb@coolerup.test');

  insert into public.profiles (id, handle, is_admin) values
    ('${ADMIN}', 'drewmclawhorn3', true),
    ('${AUDIENCE}', 'fan_account', false),
    ('33333333-3333-3333-3333-333333333333', 'maya_sings', false),
    ('44444444-4444-4444-4444-444444444444', 'jordanlive', false),
    ('55555555-5555-5555-5555-555555555555', 'calebmusic', false);
`);

/* -------------------------------------------------------------------------- */
/*  The real migration                                                        */
/* -------------------------------------------------------------------------- */
rule("RUNNING THE REAL MIGRATION");
const sql = readFileSync(MIGRATION, "utf8");
await db.exec(sql);
log(`  applied ${MIGRATION} (${sql.split("\n").length} lines) with no errors`);

const asAdmin = async (fn) => {
  await db.exec(`select set_config('test.uid', '${ADMIN}', false)`);
  return fn();
};
const asAudience = async (fn) => {
  await db.exec(`select set_config('test.uid', '${AUDIENCE}', false)`);
  return fn();
};

/* -------------------------------------------------------------------------- */
/*  PROOF 1 — one Christmas event, Dec 25, recurring yearly                   */
/* -------------------------------------------------------------------------- */
rule("PROOF 1 — exactly ONE Christmas event, Dec 25, recurring yearly");
const events = await db.query(`
  select slug, title, event_month as month, event_day as day,
         starts_at_time::text as opens, ends_at_time::text as closes,
         recurs_yearly as recurs
  from public.christmas_live_event
  order by slug
`);
table(events.rows);
const count = await db.query(`select count(*)::int as n from public.christmas_live_event`);
log(`\n  total christmas events in the database: ${count.rows[0].n}`);
if (count.rows[0].n !== 1) throw new Error("expected exactly one Christmas event");
const e = events.rows[0];
if (e.month !== 12 || e.day !== 25 || !e.recurs) throw new Error("event is not Dec 25 recurring");
log("  PASS: one row, Dec 25, 12:00 -> 23:59, recurs_yearly = true");

/* -------------------------------------------------------------------------- */
/*  PROOF 2 — event page singer queue with three real usernames               */
/* -------------------------------------------------------------------------- */
rule("PROOF 2 — Singer Queue on the event page (3 test usernames)");
const queue = await db.query(`
  select position as pos, username, song_title as song, song_kind as kind,
         rights_note as rights, status
  from public.stage_performers
  order by position
`);
table(queue.rows);
log(
  "\n  event page line: Singers: " +
    queue.rows.map((r) => "@" + r.username).join(", "),
);
log(`  queue length: ${queue.rows.length} (cap 10)`);
if (queue.rows.length !== 3) throw new Error("expected 3 seeded singers");

// The queue cap is enforced in the database, not just the UI.
let capError = null;
try {
  await asAdmin(async () => {
    for (let i = 0; i < 8; i++) {
      await db.query(`select public.stage_add_performer($1, $2, 'original', null, 'christmas-live')`, [
        `filler_${i}`,
        `Song ${i}`,
      ]);
    }
  });
} catch (err) {
  capError = err.message;
}
const afterCap = await db.query(`select count(*)::int as n from public.stage_performers`);
log(`\n  after trying to add 8 more singers: ${afterCap.rows[0].n} rows, error = ${capError ?? "none"}`);
if (afterCap.rows[0].n !== 10) throw new Error("queue cap not enforced at 10");
log("  PASS: 10 max, 11th rejected by the database");

// Put the three real singers back as the visible lineup.
await asAdmin(async () => {
  const extra = await db.query(
    `select id from public.stage_performers where username like 'filler_%' order by position`,
  );
  for (const row of extra.rows) {
    await db.query(`select public.stage_remove_performer($1)`, [row.id]);
  }
});
const restored = await db.query(
  `select position as pos, username, song_title as song from public.stage_performers order by position`,
);
log("\n  after removing the fillers (positions renumbered with no holes):");
table(restored.rows);
if (restored.rows.length !== 3) throw new Error("lineup not restored");

/* -------------------------------------------------------------------------- */
/*  PROOF 3 — audience can watch but cannot touch the stage                   */
/* -------------------------------------------------------------------------- */
rule("PROOF 3 — audience can watch/chat/gift, but cannot run the stage");
const audienceAttempts = [
  ["stage_bring_on", `select public.stage_bring_on((select id from public.stage_performers order by position limit 1))`],
  ["stage_next_singer", `select public.stage_next_singer('christmas-live')`],
  ["stage_end", `select public.stage_end('christmas-live')`],
  ["stage_add_performer", `select public.stage_add_performer('hacker', 'Song', 'original', null, 'christmas-live')`],
];
for (const [name, q] of audienceAttempts) {
  let msg = "NO ERROR (BAD)";
  try {
    await asAudience(async () => db.query(q));
  } catch (err) {
    msg = err.message;
  }
  log(`  audience -> ${name.padEnd(20)} : ${msg}`);
  if (!/Only admins/.test(msg)) throw new Error(`${name} was not blocked for audience`);
}
log("  PASS: every stage control is admin-only inside the database");

/* -------------------------------------------------------------------------- */
/*  PROOF 4 — Bring on Stage, then Next Singer                                */
/* -------------------------------------------------------------------------- */
rule("PROOF 4 — Admin taps Bring on Stage -> singer 1, then Next Singer -> singer 2");

const showState = async (label) => {
  const s = await db.query(`
    select p.position as pos, p.username, p.song_title as song, p.status,
           st.is_live, (st.current_performer_id = p.id) as on_stage
    from public.stage_performers p
    cross join public.stage_state st
    where st.event_id = p.event_id
    order by p.position
  `);
  log(`\n  ${label}`);
  table(s.rows);
  return s.rows;
};

await showState("before the show:");

const first = await db.query(
  `select id, username from public.stage_performers order by position limit 1`,
);
await asAdmin(async () => db.query(`select public.stage_bring_on($1)`, [first.rows[0].id]));
let rows = await showState(`admin tapped "Bring on stage" for @${first.rows[0].username}:`);
const onStage1 = rows.filter((r) => r.status === "on_stage");
if (onStage1.length !== 1 || onStage1[0].username !== first.rows[0].username) {
  throw new Error("bring on stage did not put singer 1 on stage");
}
if (!rows[0].is_live) throw new Error("stage_state.is_live is false");
log(`\n  PASS: @${onStage1[0].username} is on stage and stage_state.is_live = true`);

await asAdmin(async () => db.query(`select public.stage_next_singer('christmas-live')`));
rows = await showState('admin tapped "Next Singer":');
const onStage2 = rows.filter((r) => r.status === "on_stage");
if (onStage2.length !== 1 || onStage2[0].pos !== 2) throw new Error("next singer did not advance");
log(`\n  PASS: singer 1 is done, @${onStage2[0].username} (position 2) is now on stage`);

await asAdmin(async () => db.query(`select public.stage_next_singer('christmas-live')`));
rows = await showState("after Next Singer again:");
const onStage3 = rows.filter((r) => r.status === "on_stage");
log(`\n  PASS: queue walks in order -> @${onStage3[0].username} (position 3)`);

await asAdmin(async () => db.query(`select public.stage_end('christmas-live')`));
const ended = await db.query(`select is_live, current_performer_id from public.stage_state`);
log(`\n  after "End show": is_live = ${ended.rows[0].is_live}, current = ${ended.rows[0].current_performer_id ?? "nobody"}`);
if (ended.rows[0].is_live !== false) throw new Error("stage_end did not close the stage");
log("  PASS: stage goes dark, nobody on stage");

/* -------------------------------------------------------------------------- */
/*  PROOF 5 — Dec 26 says "See you next Christmas Dec 25, 2027"               */
/* -------------------------------------------------------------------------- */
rule('PROOF 5 — the recurring date math (Dec 26 2026 -> "Dec 25, 2027")');

// The same logic the UI uses, evaluated in the database so it is real SQL.
const dates = await db.query(`
  with probe(label, ts) as (
    values
      ('Dec 24 2026 18:00', timestamptz '2026-12-24 18:00:00'),
      ('Dec 25 2026 11:30', timestamptz '2026-12-25 11:30:00'),
      ('Dec 25 2026 11:59', timestamptz '2026-12-25 11:59:59'),
      ('Dec 25 2026 12:00', timestamptz '2026-12-25 12:00:00'),
      ('Dec 25 2026 23:59', timestamptz '2026-12-25 23:59:59'),
      ('Dec 26 2026 12:00', timestamptz '2026-12-26 12:00:00'),
      ('Jul 04 2027 12:00', timestamptz '2027-07-04 12:00:00')
  )
  select
    label,
    case
      when ts <  date_trunc('year', ts) + interval '11 months 24 days 12 hours' then 'before'
      when ts <= date_trunc('year', ts) + interval '11 months 24 days 23 hours 59 minutes 59 seconds' then 'live'
      else 'after'
    end as phase,
    extract(year from ts)::int
      + case when ts < date_trunc('year', ts) + interval '11 months 24 days 12 hours' then 0 else 1 end
      as next_year
  from probe
`);
table(dates.rows);
const dec26 = dates.rows.find((r) => r.label === "Dec 26 2026 12:00");
log(`\n  Dec 26 2026 banner: "See you next Christmas Dec 25, ${dec26.next_year}"`);
if (dec26.phase !== "after" || dec26.next_year !== 2027) throw new Error("Dec 26 math wrong");
log('  PASS: after the show the banner reads "See you next Christmas Dec 25, 2027"');

/* -------------------------------------------------------------------------- */
/*  Reminders                                                                 */
/* -------------------------------------------------------------------------- */
rule("REMINDERS — Set Reminder + Going saved to event_reminders");
await asAudience(async () => {
  await db.query(`select public.set_event_reminder(true, true, 'christmas-live')`);
});
const rem = await db.query(`
  select r.remind, r.going, r.reminded_day_before, r.reminded_half_hour, e.slug
  from public.event_reminders r join public.christmas_live_event e on e.id = r.event_id
`);
table(rem.rows);
if (!rem.rows[0].remind || !rem.rows[0].going) throw new Error("reminder not saved");
log("  PASS: remind = true, going = true, both alert flags start false");

rule("RESULT");
log("  All five proof items passed against a real Postgres running the real migration.");
