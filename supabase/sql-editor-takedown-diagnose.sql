-- ============================================================================
-- Coolerup / Loop  --  "IT'S NOT HIDING THE STUFF" DIAGNOSTIC
--
-- Read-only. Changes nothing. Run it in the Supabase SQL editor and read the
-- result table. It answers, in order:
--
--   1. Is the classifier even recognising bad text?   (if not -> nothing is
--      ever flagged, so nothing is ever hidden, even though bans may look ok)
--   2. Are the triggers installed AND enabled?
--   3. Is RLS actually on, and is there a RESTRICTIVE visibility guard?
--   4. How many VISIBLE rows right now would the bot flag if it looked?
--      (these are literally "the stuff people can still see")
--   5. What does a logged-out stranger actually get back?
--
-- Every row says OK / BROKEN / INFO. Anything BROKEN is your answer.
-- ============================================================================

\set ON_ERROR_STOP off

drop table if exists _diag;
create temp table _diag (step text, result text, detail text);

-- ---------------------------------------------------------------------------
-- 1. Classifier self-test.
--    If these come back null, the word lists are missing and the bot is
--    blind: it will never hide anything, no matter what RLS says.
-- ---------------------------------------------------------------------------
insert into _diag
select 'classifier: explicit text',
       case when public.safety_classify('send nudes baby','caption') is null
            then 'BROKEN' else 'OK' end,
       coalesce(public.safety_classify('send nudes baby','caption'), 'returned null');

insert into _diag
select 'classifier: harassment text',
       case when public.safety_classify('kys loser','comment') is null
            then 'BROKEN' else 'OK' end,
       coalesce(public.safety_classify('kys loser','comment'), 'returned null');

insert into _diag
select 'classifier: clean text stays clean',
       case when public.safety_classify('my cooking tutorial','caption') is null
            then 'OK' else 'BROKEN' end,
       coalesce(public.safety_classify('my cooking tutorial','caption'), 'null (correct)');

-- ---------------------------------------------------------------------------
-- 2. Triggers: installed and ENABLED.
--    tgenabled = 'O' means enabled. 'D' means someone switched it off, and a
--    disabled trigger silently never runs.
-- ---------------------------------------------------------------------------
insert into _diag
select 'trigger ' || t.tgname,
       case when t.tgenabled = 'O' then 'OK' else 'BROKEN' end,
       'tgenabled=' || t.tgenabled || ' on ' || c.relname
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname = 'public'
   and t.tgname in ('videos_safety_guard','videos_safety_guard_update',
                    'comments_safety_guard','messages_safety_guard',
                    'profiles_safety_guard','profiles_safety_guard_insert',
                    'full_videos_safety_guard','full_videos_safety_guard_update');

insert into _diag
select 'safety triggers found',
       case when count(*) >= 6 then 'OK' else 'BROKEN' end,
       count(*)::text || ' installed (need at least 6)'
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
 where not t.tgisinternal and n.nspname = 'public'
   and t.tgname like '%safety_guard%';

-- ---------------------------------------------------------------------------
-- 3. RLS + the restrictive guard.
-- ---------------------------------------------------------------------------
insert into _diag
select 'RLS enabled on ' || c.relname,
       case when c.relrowsecurity then 'OK' else 'BROKEN' end,
       case when c.relrowsecurity then 'enforced'
            else 'policies are inert -- this is why hidden rows still show' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('videos','comments','full_videos');

insert into _diag
select 'restrictive guard on ' || c.relname,
       case when exists (
              select 1 from pg_policy p
               where p.polrelid = c.oid and not p.polpermissive
                 and p.polname like '%visibility_guard%')
            then 'OK' else 'BROKEN' end,
       'a permissive-only policy set cannot hide anything'
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('videos','comments','full_videos');

-- Any permissive SELECT policy is fine ONLY if the restrictive guard exists.
-- Report them so we can see what we are up against.
insert into _diag
select 'permissive select policy: ' || p.polname,
       'INFO',
       'on ' || c.relname
  from pg_policy p join pg_class c on c.oid = p.polrelid
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('videos','comments','full_videos')
   and p.polpermissive and p.polcmd = 'r';

-- ---------------------------------------------------------------------------
-- 4. THE SMOKING GUN: visible rows the bot would flag if it looked.
--    These are the rows people can still see right now.
-- ---------------------------------------------------------------------------
insert into _diag
select 'VISIBLE videos the bot would flag',
       case when count(*) = 0 then 'OK' else 'BROKEN' end,
       count(*)::text || ' still visible -- run safety_bot_sweep() to hide them'
  from public.videos v
 where coalesce(v.hidden, false) = false
   and v.source_id is null
   and coalesce(v.source_url, '') = ''
   and coalesce(v.is_tiktok, false) = false
   and public.safety_classify(v.caption, 'caption') is not null;

insert into _diag
select 'VISIBLE comments the bot would flag',
       case when count(*) = 0 then 'OK' else 'BROKEN' end,
       count(*)::text || ' still visible'
  from public.comments c
 where public.safety_classify(c.body, 'comment') is not null;

insert into _diag
select 'VISIBLE long-form the bot would flag',
       case when count(*) = 0 then 'OK' else 'BROKEN' end,
       count(*)::text || ' still visible'
  from public.full_videos f
 where coalesce(f.hidden, false) = false
   and public.safety_classify(
         coalesce(f.title,'') || ' ' || coalesce(f.description,''), 'caption') is not null;

insert into _diag
select 'videos already hidden',
       'INFO',
       count(*)::text || ' rows have hidden = true'
  from public.videos where coalesce(hidden, false) = true;

-- ---------------------------------------------------------------------------
-- 5. What a logged-out stranger actually gets.
-- ---------------------------------------------------------------------------
do $$
declare
  n_all integer;
  n_hidden integer;
begin
  set local role anon;
  select count(*) into n_all    from public.videos;
  select count(*) into n_hidden from public.videos where coalesce(hidden, false) = true;
  reset role;

  insert into _diag values (
    'anon can read hidden videos',
    case when n_hidden = 0 then 'OK' else 'BROKEN' end,
    n_hidden::text || ' hidden rows visible to a logged-out visitor (of '
      || n_all::text || ' total)'
  );
exception when others then
  insert into _diag values ('anon visibility probe', 'ERROR', sqlerrm);
end $$;

-- ---------------------------------------------------------------------------
-- RESULT
-- ---------------------------------------------------------------------------
select step, result, detail
  from _diag
 order by case result when 'BROKEN' then 0 when 'ERROR' then 1 when 'OK' then 2 else 3 end,
          step;

select case
  when exists (select 1 from _diag where result in ('BROKEN','ERROR'))
    then 'PROBLEM FOUND -- the rows marked BROKEN above are why content is still visible'
  else 'NO PROBLEM FOUND -- the bot is hiding everything it is supposed to'
end as verdict;
