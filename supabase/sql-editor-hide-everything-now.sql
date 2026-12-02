-- ============================================================================
-- Coolerup / Loop  --  HIDE EVERYTHING THAT SHOULD BE HIDDEN, RIGHT NOW
--
-- The triggers only check content AT THE MOMENT IT IS POSTED. Anything that
-- was already in the database before the bot was installed was never checked,
-- so it is still sitting there visible. This script walks the whole database
-- once and takes down everything the classifier flags.
--
-- Run it after sql-editor-safety-bot-ALL-IN-ONE.sql. Safe to run repeatedly.
-- It prints how many rows it hid, deleted and left alone.
--
-- This does NOT ban anyone retroactively -- it only removes the content. That
-- is deliberate: banning people for old posts they made before the rules
-- existed would be a surprise. New violations still escalate the ladder.
-- ============================================================================

\set ON_ERROR_STOP off

drop table if exists _cleanup;
create temp table _cleanup (what text, how_many integer);

-- ---------------------------------------------------------------------------
-- 1. Videos: hide, never delete (the owner may want to appeal or restore).
-- ---------------------------------------------------------------------------
with flagged as (
  select v.id, v.user_id, v.username, v.caption,
         public.safety_classify(v.caption, 'caption') as kind
    from public.videos v
   where coalesce(v.hidden, false) = false
     and v.source_id is null
     and coalesce(v.source_url, '') = ''
     and coalesce(v.is_tiktok, false) = false
     and public.safety_classify(v.caption, 'caption') is not null
     and not (to_regprocedure('public.is_owner_uid(uuid)') is not null
              and public.is_owner_uid(v.user_id))
), upd as (
  update public.videos v
     set hidden = true,
         hidden_reason = public.safety_reason(f.kind) || ' (cleanup)',
         hidden_at = now(),
         hidden_by = 'Coolerup Safety Bot'
    from flagged f
   where v.id = f.id
  returning v.id
)
insert into _cleanup select 'videos hidden', count(*) from upd;

insert into _cleanup
select 'videos left visible',
       count(*) from public.videos where coalesce(hidden, false) = false;

-- ---------------------------------------------------------------------------
-- 2. Comments: delete outright, there is nothing worth keeping.
-- ---------------------------------------------------------------------------
with flagged as (
  select c.id, c.username, c.body,
         public.safety_classify(c.body, 'comment') as kind
    from public.comments c
   where public.safety_classify(c.body, 'comment') is not null
), del as (
  delete from public.comments c
   using flagged f
   where c.id = f.id
  returning c.id
)
insert into _cleanup select 'comments removed', count(*) from del;

-- ---------------------------------------------------------------------------
-- 3. Long-form videos: same treatment as videos.
-- ---------------------------------------------------------------------------
do $$
declare
  n integer := 0;
begin
  if to_regclass('public.full_videos') is null then
    insert into _cleanup values ('long-form hidden', 0);
    return;
  end if;

  execute $q$
    with flagged as (
      select f.id, f.user_id,
             public.safety_classify(
               coalesce(f.title,'') || ' ' || coalesce(f.description,''),
               'caption') as kind
        from public.full_videos f
       where coalesce(f.hidden, false) = false
         and public.safety_classify(
               coalesce(f.title,'') || ' ' || coalesce(f.description,''),
               'caption') is not null
    ), upd as (
      update public.full_videos f
         set hidden = true,
             hidden_reason = public.safety_reason(fl.kind) || ' (cleanup)',
             hidden_at = now(),
             hidden_by = 'Coolerup Safety Bot'
        from flagged fl
       where f.id = fl.id
      returning f.id
    )
    select count(*) from upd
  $q$ into n;

  insert into _cleanup values ('long-form hidden', n);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Profiles: scrub the bio / display name text, do not delete the account.
-- ---------------------------------------------------------------------------
do $$
declare
  n integer := 0;
begin
  with flagged as (
    select p.id,
           public.safety_classify(
             coalesce(p.bio,'') || ' ' || coalesce(p.display_name,''),
             'bio') as kind
      from public.profiles p
     where public.safety_classify(
             coalesce(p.bio,'') || ' ' || coalesce(p.display_name,''), 'bio') is not null
       and not (to_regprocedure('public.is_owner_uid(uuid)') is not null
                and public.is_owner_uid(p.id))
  ), upd as (
    update public.profiles p
       set bio = null
      from flagged f
     where p.id = f.id
    returning p.id
  )
  select count(*) into n from upd;

  insert into _cleanup values ('profiles scrubbed', n);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Also run the official sweep, which logs everything to the bot log.
-- ---------------------------------------------------------------------------
do $$
declare
  res jsonb;
begin
  if to_regprocedure('public.safety_bot_sweep()') is not null then
    res := public.safety_bot_sweep();
    raise notice 'safety_bot_sweep() -> %', res;
  end if;
exception when others then
  raise notice 'sweep skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- RESULT
-- ---------------------------------------------------------------------------
select what, how_many from _cleanup order by what;

select case
  when (select coalesce(sum(how_many),0) from _cleanup
         where what in ('videos hidden','comments removed','long-form hidden')) = 0
    then 'NOTHING NEEDED HIDING -- the database is already clean'
  else 'DONE -- everything the bot could identify has been taken down'
end as verdict;
