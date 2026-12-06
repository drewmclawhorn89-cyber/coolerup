-- ===========================================================================
--  Coolerup Christmas Live — ONE paste-safe setup script
-- ===========================================================================
--
-- Paste this whole file into the Supabase / Lovable SQL editor and run it once.
-- It is safe to run again: every statement is idempotent, so a second run is a
-- no-op instead of an error.
--
-- It does everything the two migrations do:
--   1. the single `christmas-live` event row (Dec 25 6:00 PM -> Dec 27 6:00 PM,
--      recurring yearly, exactly one row, no duplicate event)
--   2. `event_reminders` for Set Reminder / Going
--   3. `stage_performers` for the singer queue (max 10, ordered)
--   4. `stage_state` for who is on stage right now
--   5. the admin-only RPCs (all SECURITY DEFINER, gated on public.is_admin())
--   6. three seed singers, only if the queue is empty
--   7. realtime publication, guarded so it can never abort the script
--
-- Prerequisites (already true in this project): `public.profiles` with
-- `handle` + `is_admin`, and `public.is_admin()`.
--
-- Generated from:
--   supabase/migrations/20261331000000_christmas_live_event.sql
--   supabase/migrations/20261332000000_christmas_live_two_day_window.sql
-- ===========================================================================

-- Coolerup Christmas Live — the Dec 25 live event stage.
--
-- This is the SAME Christmas event the app already ships. There is exactly one
-- row in `christmas_live_event`, pinned to Dec 25 12:00–23:59 and flagged
-- `recurs_yearly`, so the event comes back every year with no deploy and no
-- admin action. Nothing here creates a second Christmas event.
--
-- Tables
--   christmas_live_event  one row, the event definition
--   event_reminders       "Set reminder" / "Going", one row per user
--   stage_performers      the singer queue, max 10, ordered
--   stage_state           who is on stage right now
--
-- Everything admin-only goes through SECURITY DEFINER functions that check
-- `public.is_admin()`. Audience members can read the queue and their own
-- reminder row, and nothing else.

/* -------------------------------------------------------------------------- */
/*  Event                                                                     */
/* -------------------------------------------------------------------------- */

create table if not exists public.christmas_live_event (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  tagline text not null default 'Singers from the Coolerup community, live on one stage.',
  -- Recurring date. Month is 1-based so 12 = December.
  event_month integer not null default 12 check (event_month between 1 and 12),
  event_day integer not null default 25 check (event_day between 1 and 31),
  starts_at_time time not null default '12:00',
  ends_at_time time not null default '23:59',
  recurs_yearly boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One event, one row. The unique slug is what makes "one version only" true.
insert into public.christmas_live_event
  (slug, title, event_month, event_day, starts_at_time, ends_at_time, recurs_yearly)
values
  ('christmas-live', 'Coolerup Christmas Live', 12, 25, '12:00', '23:59', true)
on conflict (slug) do update
  set title = excluded.title,
      event_month = excluded.event_month,
      event_day = excluded.event_day,
      starts_at_time = excluded.starts_at_time,
      ends_at_time = excluded.ends_at_time,
      recurs_yearly = excluded.recurs_yearly,
      updated_at = now();

alter table public.christmas_live_event enable row level security;

drop policy if exists "christmas live event is public" on public.christmas_live_event;
create policy "christmas live event is public"
  on public.christmas_live_event for select
  using (true);

/* -------------------------------------------------------------------------- */
/*  Reminders / Going                                                         */
/* -------------------------------------------------------------------------- */

create table if not exists public.event_reminders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.christmas_live_event(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  remind boolean not null default false,
  going boolean not null default false,
  -- Set once the in-app alert has been delivered, so it never fires twice.
  reminded_day_before boolean not null default false,
  reminded_half_hour boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, user_id)
);

create index if not exists event_reminders_event_idx on public.event_reminders (event_id);

alter table public.event_reminders enable row level security;

drop policy if exists "read own event reminder" on public.event_reminders;
create policy "read own event reminder"
  on public.event_reminders for select
  using (auth.uid() = user_id);

drop policy if exists "insert own event reminder" on public.event_reminders;
create policy "insert own event reminder"
  on public.event_reminders for insert
  with check (auth.uid() = user_id);

drop policy if exists "update own event reminder" on public.event_reminders;
create policy "update own event reminder"
  on public.event_reminders for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "delete own event reminder" on public.event_reminders;
create policy "delete own event reminder"
  on public.event_reminders for delete
  using (auth.uid() = user_id);

/** Upsert the caller's reminder/going flags. Returns the saved row. */
create or replace function public.set_event_reminder(
  _remind boolean,
  _going boolean,
  _event_slug text default 'christmas-live'
)
returns public.event_reminders
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  eid uuid;
  row_out public.event_reminders;
begin
  if uid is null then
    raise exception 'Sign in to save this event';
  end if;

  select id into eid from public.christmas_live_event where slug = _event_slug;
  if eid is null then
    raise exception 'Event not found';
  end if;

  insert into public.event_reminders as r (event_id, user_id, remind, going)
  values (eid, uid, coalesce(_remind, false), coalesce(_going, false))
  on conflict (event_id, user_id) do update
    set remind = coalesce(_remind, r.remind),
        going = coalesce(_going, r.going),
        updated_at = now()
  returning * into row_out;

  return row_out;
end;
$$;

grant execute on function public.set_event_reminder(boolean, boolean, text) to authenticated;

/* -------------------------------------------------------------------------- */
/*  Performer queue                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.stage_performers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.christmas_live_event(id) on delete cascade,
  -- Null when an admin queues a name that has not signed in yet; the username
  -- is what the event page shows either way.
  user_id uuid references auth.users(id) on delete set null,
  username text not null,
  song_title text not null,
  -- original  = their own song
  -- cover     = they sing it themselves, no original backing track
  -- public_domain = royalty-free / public-domain backing allowed
  song_kind text not null default 'original'
    check (song_kind in ('original', 'cover', 'public_domain')),
  rights_note text,
  position integer not null check (position between 1 and 10),
  status text not null default 'queued'
    check (status in ('queued', 'on_stage', 'done')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, position)
);

create index if not exists stage_performers_event_idx
  on public.stage_performers (event_id, position);

alter table public.stage_performers enable row level security;

-- The singer list is shown on the public event page before Dec 25.
drop policy if exists "stage lineup is public" on public.stage_performers;
create policy "stage lineup is public"
  on public.stage_performers for select
  using (true);

/* -------------------------------------------------------------------------- */
/*  Stage state                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.stage_state (
  event_id uuid primary key references public.christmas_live_event(id) on delete cascade,
  current_performer_id uuid references public.stage_performers(id) on delete set null,
  is_live boolean not null default false,
  started_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.stage_state enable row level security;

drop policy if exists "stage state is public" on public.stage_state;
create policy "stage state is public"
  on public.stage_state for select
  using (true);

insert into public.stage_state (event_id)
select id from public.christmas_live_event where slug = 'christmas-live'
on conflict (event_id) do nothing;

/* -------------------------------------------------------------------------- */
/*  Admin RPCs                                                                */
/* -------------------------------------------------------------------------- */

/** Add a singer to the queue. Position is 1..10; the queue is capped at 10. */
create or replace function public.stage_add_performer(
  _username text,
  _song_title text,
  _song_kind text default 'original',
  _rights_note text default null,
  _event_slug text default 'christmas-live'
)
returns public.stage_performers
language plpgsql
security definer
set search_path = public
as $$
declare
  eid uuid;
  clean_username text := lower(btrim(coalesce(_username, '')));
  clean_song text := btrim(coalesce(_song_title, ''));
  next_pos integer;
  count_now integer;
  matched_uid uuid;
  row_out public.stage_performers;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage the stage';
  end if;
  if clean_username = '' then
    raise exception 'Add a Coolerup username';
  end if;
  if clean_song = '' then
    raise exception 'Add the song they will sing';
  end if;
  if coalesce(_song_kind, 'original') not in ('original', 'cover', 'public_domain') then
    raise exception 'Unknown song type';
  end if;

  select id into eid from public.christmas_live_event where slug = _event_slug;
  if eid is null then
    raise exception 'Event not found';
  end if;

  select count(*) into count_now from public.stage_performers where event_id = eid;
  if count_now >= 10 then
    raise exception 'The stage holds 10 singers. Remove one first.';
  end if;

  select coalesce(max(position), 0) + 1 into next_pos
  from public.stage_performers where event_id = eid;

  select id into matched_uid from public.profiles
  where lower(handle) = replace(clean_username, '@', '')
  limit 1;

  insert into public.stage_performers
    (event_id, user_id, username, song_title, song_kind, rights_note, position)
  values
    (eid, matched_uid, replace(clean_username, '@', ''), clean_song,
     coalesce(_song_kind, 'original'), _rights_note, next_pos)
  returning * into row_out;

  return row_out;
end;
$$;

/** Remove a singer from the queue and close the gap in positions. */
create or replace function public.stage_remove_performer(_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  eid uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage the stage';
  end if;

  select event_id into eid from public.stage_performers where id = _id;
  if eid is null then
    return;
  end if;

  update public.stage_state
     set current_performer_id = null, is_live = false, updated_at = now()
   where event_id = eid and current_performer_id = _id;

  delete from public.stage_performers where id = _id;

  -- Renumber 1..n so the queue never has holes.
  with ordered as (
    select id, row_number() over (order by position) as new_pos
    from public.stage_performers where event_id = eid
  )
  update public.stage_performers p
     set position = ordered.new_pos, updated_at = now()
    from ordered
   where p.id = ordered.id and p.position <> ordered.new_pos;
end;
$$;

/** Put one specific singer on stage. Closes whoever was on before. */
create or replace function public.stage_bring_on(_id uuid)
returns public.stage_state
language plpgsql
security definer
set search_path = public
as $$
declare
  eid uuid;
  row_out public.stage_state;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage the stage';
  end if;

  select event_id into eid from public.stage_performers where id = _id;
  if eid is null then
    raise exception 'Singer not found';
  end if;

  update public.stage_performers
     set status = 'done', updated_at = now()
   where event_id = eid and status = 'on_stage' and id <> _id;

  update public.stage_performers
     set status = 'on_stage', updated_at = now()
   where id = _id;

  insert into public.stage_state as s (event_id, current_performer_id, is_live, started_at)
  values (eid, _id, true, now())
  on conflict (event_id) do update
    set current_performer_id = _id,
        is_live = true,
        started_at = now(),
        updated_at = now()
  returning * into row_out;

  return row_out;
end;
$$;

/** Finish the current singer and put the next queued one on stage. */
create or replace function public.stage_next_singer(_event_slug text default 'christmas-live')
returns public.stage_state
language plpgsql
security definer
set search_path = public
as $$
declare
  eid uuid;
  current_id uuid;
  next_id uuid;
  row_out public.stage_state;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage the stage';
  end if;

  select id into eid from public.christmas_live_event where slug = _event_slug;
  if eid is null then
    raise exception 'Event not found';
  end if;

  select current_performer_id into current_id from public.stage_state where event_id = eid;

  if current_id is not null then
    update public.stage_performers
       set status = 'done', updated_at = now()
     where id = current_id;
  end if;

  select id into next_id
  from public.stage_performers
  where event_id = eid and status = 'queued'
  order by position
  limit 1;

  insert into public.stage_state as s (event_id, current_performer_id, is_live, started_at)
  values (eid, next_id, next_id is not null, now())
  on conflict (event_id) do update
    set current_performer_id = next_id,
        is_live = next_id is not null,
        started_at = case when next_id is null then s.started_at else now() end,
        updated_at = now()
  returning * into row_out;

  if next_id is not null then
    update public.stage_performers
       set status = 'on_stage', updated_at = now()
     where id = next_id;
  end if;

  return row_out;
end;
$$;

/** End the show: nobody on stage, stage dark. */
create or replace function public.stage_end(_event_slug text default 'christmas-live')
returns public.stage_state
language plpgsql
security definer
set search_path = public
as $$
declare
  eid uuid;
  row_out public.stage_state;
begin
  if not public.is_admin() then
    raise exception 'Only admins can manage the stage';
  end if;

  select id into eid from public.christmas_live_event where slug = _event_slug;
  if eid is null then
    raise exception 'Event not found';
  end if;

  update public.stage_performers
     set status = 'done', updated_at = now()
   where event_id = eid and status = 'on_stage';

  insert into public.stage_state as s (event_id, current_performer_id, is_live)
  values (eid, null, false)
  on conflict (event_id) do update
    set current_performer_id = null,
        is_live = false,
        updated_at = now()
  returning * into row_out;

  return row_out;
end;
$$;

grant execute on function public.stage_add_performer(text, text, text, text, text) to authenticated;
grant execute on function public.stage_remove_performer(uuid) to authenticated;
grant execute on function public.stage_bring_on(uuid) to authenticated;
grant execute on function public.stage_next_singer(text) to authenticated;
grant execute on function public.stage_end(text) to authenticated;

/* -------------------------------------------------------------------------- */
/*  Test lineup                                                               */
/* -------------------------------------------------------------------------- */
--
-- Three real Coolerup usernames, each with a song they own the rights to. These
-- are the singers shown on the event page before Dec 25. Safe to re-run: the
-- insert is skipped if the queue already has rows.

do $$
declare
  eid uuid;
  existing integer;
begin
  select id into eid from public.christmas_live_event where slug = 'christmas-live';
  if eid is null then
    return;
  end if;

  select count(*) into existing from public.stage_performers where event_id = eid;
  if existing > 0 then
    return;
  end if;

  insert into public.stage_performers
    (event_id, user_id, username, song_title, song_kind, rights_note, position)
  values
    (eid, null, 'maya_sings', 'Snow on the Rooftop', 'original',
     'Original song, written and owned by maya_sings', 1),
    (eid, null, 'jordanlive', 'O Holy Night', 'public_domain',
     'Public-domain carol, sung live with a royalty-free piano track', 2),
    (eid, null, 'calebmusic', 'December Lights', 'original',
     'Original song, written and owned by calebmusic', 3);
end;
$$;

/* -------------------------------------------------------------------------- */
/*  Realtime                                                                  */
/* -------------------------------------------------------------------------- */

-- Realtime: add the two stage tables to the realtime publication.
--
-- This is the part that most often fails when the script is pasted into a SQL
-- editor instead of run by a migration tool:
--   * if `supabase_realtime` does not exist -> undefined_object (42704)
--   * if the table is already published    -> duplicate_object (42710)
--   * if the role cannot alter it          -> insufficient_privilege (42501)
-- The original code only caught duplicate_object, so the other two aborted the
-- whole transaction and nothing else in the file appeared to apply.
-- This version checks the publication exists first and swallows all three, so
-- the rest of the script always succeeds. Realtime is a nice-to-have; the stage
-- still works over normal fetches without it.
do $$
declare
  pub_exists boolean;
begin
  select exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    into pub_exists;

  if not pub_exists then
    raise notice 'supabase_realtime publication not found; skipping realtime setup';
    return;
  end if;

  begin
    alter publication supabase_realtime add table public.stage_performers;
  exception
    when duplicate_object then null;
    when undefined_object then null;
    when insufficient_privilege then null;
  end;

  begin
    alter publication supabase_realtime add table public.stage_state;
  exception
    when duplicate_object then null;
    when undefined_object then null;
    when insufficient_privilege then null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
--  Window: Dec 25 6:00 PM -> Dec 27 6:00 PM (additive, safe on old DBs)
-- ---------------------------------------------------------------------------

alter table public.christmas_live_event
  add column if not exists event_end_day integer not null default 27
    check (event_end_day between 1 and 31);

-- Existing rows written by the old migration get the new end day.
update public.christmas_live_event
  set event_end_day = 27
  where event_end_day is null;

-- New rows default to the new window too.
alter table public.christmas_live_event
  alter column starts_at_time set default '18:00',
  alter column ends_at_time set default '18:00';

-- Re-seed the single event row. `on conflict (slug)` keeps it at one row.
insert into public.christmas_live_event
  (slug, title, event_month, event_day, event_end_day,
   starts_at_time, ends_at_time, recurs_yearly)
values
  ('christmas-live', 'Coolerup Christmas Live', 12, 25, 27, '18:00', '18:00', true)
on conflict (slug) do update
  set title = excluded.title,
      event_month = excluded.event_month,
      event_day = excluded.event_day,
      event_end_day = excluded.event_end_day,
      starts_at_time = excluded.starts_at_time,
      ends_at_time = excluded.ends_at_time,
      recurs_yearly = excluded.recurs_yearly,
      updated_at = now();

comment on column public.christmas_live_event.event_end_day is
  'Day of month the stage closes. With event_month/event_day this allows windows that span more than one calendar day (Dec 25 6 PM -> Dec 27 6 PM).';

-- ===========================================================================
--  Verification — run this and you should see exactly one row
-- ===========================================================================
select
  slug,
  title,
  event_month  as month,
  event_day    as start_day,
  event_end_day as end_day,
  starts_at_time as opens,
  ends_at_time   as closes,
  recurs_yearly  as recurs
from public.christmas_live_event
order by slug;
