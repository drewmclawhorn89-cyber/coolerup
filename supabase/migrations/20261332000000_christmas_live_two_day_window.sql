-- Coolerup Christmas Live — widen the stage to a 48-hour window.
--
-- Before: Dec 25, 12:00 PM -> 11:59 PM (one calendar day).
-- Now:    Dec 25, 6:00 PM  -> Dec 27, 6:00 PM (Sunday, 48 hours).
--
-- The end lands two calendar days after the start, so the event needs an end
-- *day* and not just an end time. This is an additive migration: it adds
-- `event_end_day` with `if not exists`, so it is safe on databases that already
-- ran 20261331000000_christmas_live_event.sql, and it re-seeds the one and only
-- event row in place. Still exactly one event, one row, no duplicate banner.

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
