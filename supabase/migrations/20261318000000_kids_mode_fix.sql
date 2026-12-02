-- ===========================================================================
-- 20261318000000 · COOLERUP KIDS VIDEO VISIBILITY & ADMIN APPROVAL FIX
--
-- Strictly additive & idempotent. Zero deletions of videos, likes, follows,
-- or comments. Safe whether or not optional columns exist on `public.videos`.
-- ===========================================================================

alter table public.videos
  add column if not exists kid_safe boolean not null default false;

alter table public.videos
  add column if not exists kid_age_group text not null default 'all';

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'videos' and column_name = 'hidden'
  ) then
    execute 'create index if not exists idx_videos_kid_safe_feed_v2 on public.videos (kid_safe, created_at desc) where kid_safe = true and coalesce(hidden, false) = false';
  else
    create index if not exists idx_videos_kid_safe_feed_v2
      on public.videos (kid_safe, created_at desc)
      where kid_safe = true;
  end if;
end $$;

-- Ensure permissive SELECT access for approved kid_safe videos (even when
-- `hidden` is NULL on older rows). Restrictive policies like
-- "banned authors are hidden" and "private account videos hidden" still apply.
do $$
declare
  has_hidden boolean;
  has_hidden_at boolean;
  pred text := 'coalesce(kid_safe, false) = true';
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'videos' and column_name = 'hidden'
  ) into has_hidden;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'videos' and column_name = 'hidden_at'
  ) into has_hidden_at;

  if has_hidden then
    pred := pred || ' and coalesce(hidden, false) = false';
  end if;
  if has_hidden_at then
    pred := pred || ' and hidden_at is null';
  end if;

  execute 'drop policy if exists "videos_select_kid_safe" on public.videos';
  execute format(
    'create policy "videos_select_kid_safe" on public.videos as permissive for select to anon, authenticated using (%s)',
    pred
  );
end $$;

-- Align Kids Admin checks with main `/admin` checks (`am_i_admin()`,
-- `is_admin_uid()`, `has_role()`, `user_roles`, and `is_owner_uid()`).
create or replace function public.is_kids_admin(_uid uuid default auth.uid())
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  ok boolean := false;
begin
  if _uid is null then
    return false;
  end if;

  if _uid = auth.uid() and to_regprocedure('public.am_i_admin()') is not null then
    begin
      if coalesce(public.am_i_admin(), false) then
        return true;
      end if;
    exception when others then
      null;
    end;
  end if;

  if to_regprocedure('public.is_admin_uid(uuid)') is not null then
    begin
      if coalesce(public.is_admin_uid(_uid), false) then
        return true;
      end if;
    exception when others then
      null;
    end;
  end if;

  if to_regprocedure('public.has_role(uuid, public.app_role)') is not null then
    begin
      execute 'select public.has_role($1, ''admin''::public.app_role)'
        into ok
        using _uid;
      if coalesce(ok, false) then
        return true;
      end if;
    exception when others then
      ok := false;
    end;
  end if;

  if to_regclass('public.user_roles') is not null then
    begin
      execute 'select exists (
        select 1 from public.user_roles
         where user_id = $1
           and role::text in (''admin'', ''owner'', ''moderator'')
      )'
        into ok
        using _uid;
      if coalesce(ok, false) then
        return true;
      end if;
    exception when others then
      ok := false;
    end;
  end if;

  if to_regprocedure('public.is_owner_uid(uuid)') is not null then
    begin
      return coalesce(public.is_owner_uid(_uid), false);
    exception when others then
      return false;
    end;
  end if;

  return false;
end;
$$;

revoke all on function public.is_kids_admin(uuid) from public;
grant execute on function public.is_kids_admin(uuid) to authenticated;

-- Schema-safe Admin video listing (works even if optional columns don't exist).
create or replace function public.admin_list_videos_for_kids(
  _limit integer default 100,
  _filter text default 'all',
  _search text default ''
)
returns table (
  id uuid,
  username text,
  caption text,
  video_url text,
  created_at timestamptz,
  kid_safe boolean,
  kid_age_group text,
  is_mature boolean,
  is_paid boolean,
  is_tiktok boolean,
  hidden boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_cap integer := greatest(1, least(coalesce(_limit, 100), 250));
  v_q text := btrim(coalesce(_search, ''));
begin
  if v_uid is null or not public.is_kids_admin(v_uid) then
    raise exception 'Admin access required.';
  end if;

  return query
  select
    v.id,
    v.username,
    v.caption,
    v.video_url,
    v.created_at,
    coalesce(v.kid_safe, false) as kid_safe,
    coalesce(v.kid_age_group, 'all') as kid_age_group,
    coalesce((to_jsonb(v)->>'is_mature')::boolean, false) as is_mature,
    coalesce((to_jsonb(v)->>'is_paid')::boolean, false) as is_paid,
    coalesce((to_jsonb(v)->>'is_tiktok')::boolean, false) as is_tiktok,
    coalesce((to_jsonb(v)->>'hidden')::boolean, false) as hidden
  from public.videos v
  where coalesce((to_jsonb(v)->>'hidden')::boolean, false) = false
    and (to_jsonb(v)->>'hidden_at') is null
    and (
      _filter = 'all'
      or (_filter = 'kid_safe' and coalesce(v.kid_safe, false) = true)
      or (_filter = 'pending' and coalesce(v.kid_safe, false) = false)
    )
    and (
      v_q = ''
      or v.caption ilike '%' || v_q || '%'
      or v.username ilike '%' || v_q || '%'
    )
  order by v.created_at desc
  limit v_cap;
end;
$$;

revoke all on function public.admin_list_videos_for_kids(integer, text, text) from public;
grant execute on function public.admin_list_videos_for_kids(integer, text, text) to authenticated;

-- Update the Kids safety trigger so local CapCut/corner-overlay uploads aren't
-- silently stripped to kid_safe = false, while still strictly blocking 18+,
-- paid, TikTok/external URLs, hidden rows, and unsafe captions/usernames.
create or replace function public.enforce_videos_kids_safety()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  row_json jsonb := to_jsonb(new);
  combined text;
  src_provider text := lower(btrim(coalesce(row_json->>'source_provider', '')));
begin
  if new.kid_age_group is null or new.kid_age_group not in ('all', 'younger', 'older', 'tween') then
    new.kid_age_group := 'all';
  end if;

  if coalesce(new.kid_safe, false) = false then
    new.kid_safe := false;
    return new;
  end if;

  if coalesce((row_json->>'is_mature')::boolean, false)
     or coalesce((row_json->>'is_paid')::boolean, false)
     or coalesce((row_json->>'is_tiktok')::boolean, false)
     or nullif(btrim(coalesce(row_json->>'tiktok_id', '')), '') is not null
     or nullif(btrim(coalesce(row_json->>'source_url', '')), '') is not null
     or (src_provider <> '' and src_provider <> 'coolerup')
     or coalesce((row_json->>'hidden')::boolean, false)
     or (row_json->>'hidden_at') is not null
     or coalesce(row_json->>'video_url', '') ~* '(tiktok\.com|youtube\.com|youtu\.be|instagram\.com|vimeo\.com)'
  then
    new.kid_safe := false;
    return new;
  end if;

  combined := coalesce(row_json->>'caption', '') || ' ' || coalesce(row_json->>'username', '');
  if combined ~* '(https?://|www\.|link\s+in\s+bio|cash\s?app|venmo|paypal|only\s*fans|telegram|t\.me/|discord\.gg|crypto\s*giveaway|free\s+money|dm\s+me\s+for)'
     or combined ~* '\m(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dick\w*|pussy|whore\w*|slut\w*|motherfucker\w*|stfu|wtf|bullshit|jackass|dumbass|nude|nudes|naked|nsfw|18\+|onlyfans|porn\w*|sex\w*|lingerie|stripper|stripping|thirst\s?trap|horny|erotic\w*|fetish\w*|kink\w*|boobs|tits|booty|hooker|escort|murder\w*|shoot(?:ing|er)?|gunshot|stab(?:bing|bed)?|gore|gory|decapitat\w*|behead\w*|tortur\w*|bloodbath|homicide|massacre|jumpscare\w*|horror|nightmare|demon(?:ic)?|satan(?:ic)?|creepypasta|slenderman|possessed|dating|tinder|hinge|bumble|hookup|alcohol|beer|wine|vodka|tequila|whiskey|bourbon|drunk|wasted|hangover|weed|marijuana|cannabis|cocaine|meth|heroin|fentanyl|vape|vaping|nicotine|cigarette|blunt|bong|suicid\w*|self[\s-]?harm|overdose|anorexi\w*|bulimi\w*)\M'
  then
    new.kid_safe := false;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_videos_kids_safety on public.videos;
create trigger trg_enforce_videos_kids_safety
  before insert or update
  on public.videos
  for each row
  execute function public.enforce_videos_kids_safety();

-- Ensure authenticated creators can toggle kid_safe/kid_age_group on their own videos.
grant select, update (kid_safe, kid_age_group) on public.videos to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'videos'
      and cmd = 'UPDATE'
  ) then
    create policy "videos_update_own"
      on public.videos
      as permissive
      for update
      to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end $$;

-- Return the actual persisted kid_safe flag so blocked 18+/paid/TikTok/link clips
-- never report false success if blocked by the safety trigger.
create or replace function public.admin_set_video_kid_safe(
  _video_id uuid,
  _kid_safe boolean,
  _age_group text default 'all'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_age text := coalesce(nullif(btrim(_age_group), ''), 'all');
  v_saved_safe boolean;
  v_saved_age text;
begin
  if v_uid is null or not public.is_kids_admin(v_uid) then
    return jsonb_build_object('ok', false, 'error', 'Admin access required.');
  end if;

  if v_age not in ('all', 'younger', 'older', 'tween') then
    return jsonb_build_object('ok', false, 'error', 'Invalid kid age group.');
  end if;

  update public.videos
     set kid_safe = coalesce(_kid_safe, false),
         kid_age_group = v_age
   where id = _video_id
  returning kid_safe, kid_age_group into v_saved_safe, v_saved_age;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Video not found.');
  end if;

  if coalesce(_kid_safe, false) = true and coalesce(v_saved_safe, false) = false then
    return jsonb_build_object(
      'ok', false,
      'error', 'Blocked by Kids Mode safety rules (18+, paid, TikTok, link, or adult words in caption/handle).'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'video_id', _video_id,
    'kid_safe', coalesce(v_saved_safe, false),
    'kid_age_group', coalesce(v_saved_age, v_age)
  );
end;
$$;

revoke all on function public.admin_set_video_kid_safe(uuid, boolean, text) from public;
grant execute on function public.admin_set_video_kid_safe(uuid, boolean, text) to authenticated;

notify pgrst, 'reload schema';
