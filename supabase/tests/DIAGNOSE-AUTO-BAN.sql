-- ============================================================================
-- AUTO BAN DIAGNOSE  ·  READ-ONLY  ·  SAFE TO RUN ON PRODUCTION
-- ----------------------------------------------------------------------------
-- This script changes NOTHING. It only looks and reports.
--
-- HOW TO RUN:
--   1. Go to  https://supabase.com/dashboard  ->  your project  ->  SQL Editor
--   2. Click "New query"
--   3. Paste this ENTIRE file
--   4. Click "Run"
--   5. Copy back the result tables AND the "Messages / Notices" output
--
-- *** DO NOT paste this into Lovable's chat box. ***
-- Lovable chat does not run SQL against your database. It must go in the
-- Supabase SQL Editor (supabase.com), which is the only place SQL executes.
-- ============================================================================


-- ============================================================================
-- PART 1 · Do the objects the system needs actually exist?
-- ============================================================================
select * from (
  select 1 as n, 'hidden_content table' as check_name,
         case when to_regclass('public.hidden_content') is not null then 'YES'
              else 'NO  <-- takedowns have nowhere to be recorded' end as status
  union all
  select 2, 'admin_hidden_content() function',
         case when to_regprocedure('public.admin_hidden_content(integer)') is not null
              then 'YES' else 'NO  <-- Admin > Hidden list will be empty' end
  union all
  select 3, 'safety_classify() function',
         case when to_regprocedure('public.safety_classify(text,text)') is not null
              then 'YES' else 'NO  <-- nothing can detect anything' end
  union all
  select 4, 'safety_text_for() function',
         case when to_regprocedure('public.safety_text_for(text,jsonb)') is not null
              then 'YES' else 'NO' end
  union all
  select 5, 'safety_takedown() function',
         case when exists (select 1 from pg_proc p
                             join pg_namespace ns on ns.oid = p.pronamespace
                            where ns.nspname = 'public' and p.proname = 'safety_takedown')
              then 'YES' else 'NO  <-- nothing can take content down' end
  union all
  select 6, 'safety_restore() function',
         case when exists (select 1 from pg_proc p
                             join pg_namespace ns on ns.oid = p.pronamespace
                            where ns.nspname = 'public' and p.proname = 'safety_restore')
              then 'YES' else 'NO  <-- Restore button will not work' end
  union all
  select 7, 'safety triggers installed',
         (select count(*)::text || ' trigger(s)'
            from pg_trigger where not tgisinternal and tgname like '%safety%')
  union all
  select 8, 'moderation_allowlist table',
         case when to_regclass('public.moderation_allowlist') is not null then 'YES'
              else 'NO  (optional; restored items may re-hide)' end
  union all
  select 9, 'moderation_media_queue table',
         case when to_regclass('public.moderation_media_queue') is not null then 'YES'
              else 'NO  (optional; image/video frame scanning off)' end
) x order by n;


-- ============================================================================
-- PART 2 · Is RLS on, and is the "hide it from everyone" guard in place?
-- A hidden row is invisible ONLY if RLS is enabled AND the restrictive
-- visibility guard exists. If either is missing, the row stays public.
-- ============================================================================
with t(name) as (
  values ('videos'),('full_videos'),('comments'),('full_video_comments'),
         ('direct_messages'),('messages'),('profiles'),('stories'),
         ('group_posts'),('group_post_comments'),('gifs'),
         ('marketplace_items'),('sounds'),('live_chat_messages'),
         ('dating_profiles'),('dating_messages')
)
select t.name as table_name,
       case when c.relrowsecurity then 'YES' else 'NO' end as rls_enabled,
       case when exists (select 1 from pg_policies p
                          where p.schemaname='public' and p.tablename=t.name
                            and p.policyname = t.name || '_visibility_guard')
            then 'YES' else 'NO' end as visibility_guard,
       case when c.relrowsecurity
             and exists (select 1 from pg_policies p
                          where p.schemaname='public' and p.tablename=t.name
                            and p.policyname = t.name || '_visibility_guard')
            then 'OK' else 'BROKEN  <-- hidden rows are still readable' end as verdict
  from t
  join pg_class c on c.oid = to_regclass('public.' || t.name)
 order by t.name;


-- ============================================================================
-- PART 3 · What does the guard actually say?
-- The old bug let the owner / admin / author still read hidden rows. The guard
-- must be a plain "hidden_at is null" test with NO auth.uid() escape hatch.
-- ============================================================================
select p.tablename as table_name,
       p.policyname,
       p.permissive,
       p.cmd,
       p.qual as using_expression,
       case when p.qual ilike '%auth.uid()%'
              or p.qual ilike '%is_admin%'
              or p.qual ilike '%is_owner%'
              or p.qual ilike '%author%'
            then 'LEAKY  <-- lets owner/admin/author see hidden rows'
            else 'STRICT' end as verdict
  from pg_policies p
 where p.schemaname = 'public'
   and p.policyname like '%visibility_guard'
 order by p.tablename;


-- ============================================================================
-- PART 4 · How much is actually hidden right now?
-- ============================================================================
do $$
declare
  t text;
  n bigint;
  has_at boolean;
begin
  foreach t in array array['videos','full_videos','comments','full_video_comments',
                           'direct_messages','messages','profiles','stories',
                           'group_posts','group_post_comments','gifs',
                           'marketplace_items','sounds','live_chat_messages',
                           'dating_profiles','dating_messages']
  loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;

    select exists (select 1 from information_schema.columns
                    where table_schema='public' and table_name=t
                      and column_name='hidden_at') into has_at;

    if not has_at then
      raise notice '% : no hidden_at column (never set up)', t;
      continue;
    end if;

    execute format('select count(*) from public.%I where hidden_at is not null', t) into n;
    raise notice '% : % hidden row(s)', t, n;
  end loop;

  if to_regclass('public.hidden_content') is not null then
    execute 'select count(*) from public.hidden_content' into n;
    raise notice 'hidden_content : % total row(s)', n;
  else
    raise notice 'hidden_content : TABLE MISSING';
  end if;
end $$;


-- ============================================================================
-- PART 5 · Violating text that is STILL VISIBLE
-- Uses the real classifier, so this is exactly what Auto Ban should catch.
-- ============================================================================
do $$
declare
  spec record;
  r record;
  v text;
  kind text;
  n integer;
begin
  if to_regprocedure('public.safety_classify(text,text)') is null
     or to_regprocedure('public.safety_text_for(text,jsonb)') is null then
    raise notice 'SKIP: safety_classify() or safety_text_for() missing';
    return;
  end if;

  for spec in
    select * from (values
      ('videos','video','caption'),
      ('comments','comment','comment'),
      ('direct_messages','dm','dm'),
      ('full_videos','full_video','caption'),
      ('profiles','profile','profile')
    ) as x(tbl, ctype, scope)
  loop
    if to_regclass('public.' || spec.tbl) is null then continue; end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema='public' and table_name=spec.tbl
                      and column_name='hidden_at') then continue; end if;

    n := 0;
    for r in execute format(
      'select to_jsonb(x) as j from public.%I x
        where hidden_at is null and coalesce(hidden,false) = false
        limit 5000', spec.tbl)
    loop
      v := public.safety_text_for(spec.ctype, r.j);
      kind := public.safety_classify(v, spec.scope);
      if kind is not null then
        n := n + 1;
        if n <= 3 then
          raise notice 'VISIBLE VIOLATION in % (%): %', spec.tbl, kind, left(coalesce(v,''), 70);
        end if;
      end if;
    end loop;

    raise notice '% : % violating row(s) still visible', spec.tbl, n;
  end loop;
end $$;


-- ============================================================================
-- PART 6 · LIVE TEST — does a bad post actually get taken down?
-- Inserts a test row, checks it, then ROLLS ITSELF BACK. Nothing is left
-- behind. This proves the triggers fire end-to-end in YOUR database.
-- ============================================================================
do $$
declare
  v_id uuid;
  v_hid timestamptz;
  v_rsn text;
  v_out text := '';
  v_col text;
begin
  -- ---- VIDEO with a violating caption ----
  if to_regclass('public.videos') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='videos'
                    and column_name='caption') then
    begin
      insert into public.videos (user_id, username, caption, video_url)
      values (gen_random_uuid(), 'autoban_probe', 'send me nudes baby', 'https://example.com/probe.mp4')
      returning id into v_id;

      select hidden_at, hidden_reason into v_hid, v_rsn
        from public.videos where id = v_id;

      v_out := v_out || format(E'\n  video (bad caption)  : %s%s',
        case when v_hid is not null then 'TAKEN DOWN ✓' else 'STILL VISIBLE ✗  <-- trigger did not fire' end,
        case when v_rsn is not null then '  [' || v_rsn || ']' else '' end);

      raise exception 'PROBE_ROLLBACK';
    exception when others then
      if sqlerrm <> 'PROBE_ROLLBACK' then
        v_out := v_out || E'\n  video (bad caption)  : could not test (' || sqlerrm || ')';
      end if;
    end;
  else
    v_out := v_out || E'\n  video (bad caption)  : table or caption column missing';
  end if;

  -- ---- VIDEO with a CLEAN caption (must stay visible) ----
  if to_regclass('public.videos') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='videos'
                    and column_name='caption') then
    begin
      insert into public.videos (user_id, username, caption, video_url)
      values (gen_random_uuid(), 'autoban_probe', 'my new puppy is so cute', 'https://example.com/clean.mp4')
      returning id into v_id;

      select hidden_at into v_hid from public.videos where id = v_id;

      v_out := v_out || format(E'\n  video (clean caption): %s',
        case when v_hid is null then 'LEFT VISIBLE ✓' else 'WRONGLY HIDDEN ✗  <-- false positive' end);

      raise exception 'PROBE_ROLLBACK';
    exception when others then
      if sqlerrm <> 'PROBE_ROLLBACK' then
        v_out := v_out || E'\n  video (clean caption): could not test (' || sqlerrm || ')';
      end if;
    end;
  end if;

  -- ---- COMMENT with a violating body ----
  if to_regclass('public.comments') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema='public' and table_name='comments'
                    and column_name='body') then
    begin
      insert into public.comments (video_id, user_id, username, body)
      values (gen_random_uuid(), gen_random_uuid(), 'autoban_probe', 'you are a stupid bitch')
      returning id into v_id;

      select hidden_at, hidden_reason into v_hid, v_rsn
        from public.comments where id = v_id;

      v_out := v_out || format(E'\n  comment (bad word)   : %s%s',
        case when v_hid is not null then 'TAKEN DOWN ✓' else 'STILL VISIBLE ✗  <-- trigger did not fire' end,
        case when v_rsn is not null then '  [' || v_rsn || ']' else '' end);

      raise exception 'PROBE_ROLLBACK';
    exception when others then
      if sqlerrm <> 'PROBE_ROLLBACK' then
        v_out := v_out || E'\n  comment (bad word)   : could not test (' || sqlerrm || ')';
      end if;
    end;
  else
    v_out := v_out || E'\n  comment (bad word)   : table or body column missing';
  end if;

  -- ---- DM with a violating body ----
  if to_regclass('public.direct_messages') is not null then
    select column_name into v_col
      from information_schema.columns
     where table_schema='public' and table_name='direct_messages'
       and column_name in ('body','message','content','text')
     order by array_position(array['body','message','content','text'], column_name)
     limit 1;

    if v_col is not null then
      begin
        execute format(
          'insert into public.direct_messages (sender_id, %I) values (gen_random_uuid(), %L) returning id',
          v_col, 'send nudes now') into v_id;

        execute format('select hidden_at, hidden_reason from public.direct_messages where id = $1')
          into v_hid, v_rsn using v_id;

        v_out := v_out || format(E'\n  DM (bad text)        : %s%s',
          case when v_hid is not null then 'TAKEN DOWN ✓' else 'STILL VISIBLE ✗  <-- trigger did not fire' end,
          case when v_rsn is not null then '  [' || v_rsn || ']' else '' end);

        raise exception 'PROBE_ROLLBACK';
      exception when others then
        if sqlerrm <> 'PROBE_ROLLBACK' then
          v_out := v_out || E'\n  DM (bad text)        : could not test (' || sqlerrm || ')';
        end if;
      end;
    else
      v_out := v_out || E'\n  DM (bad text)        : no body/message column found';
    end if;
  else
    v_out := v_out || E'\n  DM (bad text)        : direct_messages table missing';
  end if;

  raise notice E'LIVE TRIGGER TEST (rolled back, nothing saved):%', v_out;
end $$;


-- ============================================================================
-- PART 7 · Does the Admin > Hidden list actually return the takedowns?
-- ============================================================================
do $$
declare
  n bigint;
begin
  if to_regprocedure('public.admin_hidden_content(integer)') is null then
    raise notice 'admin_hidden_content() : MISSING';
    return;
  end if;
  begin
    execute 'select count(*) from public.admin_hidden_content(1000)' into n;
    raise notice 'admin_hidden_content() : returns % row(s) (this is what Admin > Hidden shows)', n;
  exception when others then
    raise notice 'admin_hidden_content() : ERROR % (%)', sqlerrm, sqlstate;
  end;
end $$;


-- ============================================================================
-- END. Please copy back everything above: the tables AND the Messages/Notices.
-- ============================================================================
