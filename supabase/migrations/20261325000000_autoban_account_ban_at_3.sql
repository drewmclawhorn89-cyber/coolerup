-- ============================================================================
-- Auto Ban: ban the account at 3 violations
-- ============================================================================
-- Behaviour
-- ---------
--   * A video that breaks the rules is hidden. Only that video. (unchanged)
--   * Each distinct video hidden by Auto Ban is one strike.
--   * On the 3rd strike the ACCOUNT is banned, not just the video.
--
-- Why this is different from the cascade that was removed in
-- 20261324000000_autoban_no_mass_ban.sql
-- --------------------------------------------------------------------------
-- The cascade hid every remaining video on the account but left the account
-- itself untouched: the person could keep posting, and nothing in the UI said
-- "banned". That is a silent mass-delete.
--
-- This bans the account properly, through public.banned_users. That table
-- already has the whole pipeline behind it:
--   * account_is_banned() / handle_is_banned() restrictive RLS policies
--   * ban_hides_author_content() trigger, which hides their content with the
--     reason 'Author banned' and restores it if the ban is lifted
--   * the existing admin ban/unban screens
--
-- So a ban here is a real, reversible, visible account ban that happens to
-- also remove their content - which is what a ban is supposed to mean.
--
-- The threshold lives in one place: public.safety_ban_threshold().
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. The threshold. Change the 3 here if you ever want a different number.
-- ---------------------------------------------------------------------------
create or replace function public.safety_ban_threshold()
returns integer
language sql
immutable
as $$
  select 3
$$;

grant execute on function public.safety_ban_threshold() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. How many strikes does this account have?
-- ---------------------------------------------------------------------------
-- A strike is a distinct video of theirs that Auto Ban hid. Videos hidden by
-- the ban itself ('Author banned') do not count, otherwise the count would
-- feed on its own output.
create or replace function public.safety_account_strikes(_uid uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(count(distinct v.id), 0)::integer
    from public.videos v
   where _uid is not null
     and v.user_id = _uid
     and v.hidden_at is not null
     and coalesce(v.hidden_reason, '') like 'Auto Ban:%'
     and coalesce(v.hidden_reason, '') <> 'Author banned'
$$;

revoke all on function public.safety_account_strikes(uuid) from public, anon, authenticated;
grant execute on function public.safety_account_strikes(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Ban the account
-- ---------------------------------------------------------------------------
-- Idempotent: if the account is already banned, refresh the reason and return
-- the existing ban. Never bans the owner or an admin.
create or replace function public.safety_ban_account(
  _uid     uuid,
  _reason  text default null,
  _handle  text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_handle   text := nullif(btrim(coalesce(_handle, '')), '');
  v_reason   text;
  v_strikes  int;
  v_username text;
begin
  if _uid is null then
    return 'no_user';
  end if;

  -- Never auto-ban the owner or an admin.
  begin
    if public.is_owner_uid(_uid) or public.is_admin_uid(_uid) then
      return 'protected';
    end if;
  exception when others then
    null;
  end;

  v_strikes := public.safety_account_strikes(_uid);
  v_reason  := coalesce(
    nullif(btrim(_reason), ''),
    'Auto Ban: ' || v_strikes || ' videos removed'
  );

  -- banned_users.username is NOT NULL UNIQUE, so we always need one.
  if v_handle is null then
    begin
      select nullif(btrim(p.handle), '') into v_handle
        from public.profiles p
       where p.id = _uid
       limit 1;
    exception when others then
      v_handle := null;
    end;
  end if;

  if v_handle is null then
    begin
      select nullif(btrim(v.username), '') into v_handle
        from public.videos v
       where v.user_id = _uid
         and nullif(btrim(v.username), '') is not null
       limit 1;
    exception when others then
      v_handle := null;
    end;
  end if;

  v_username := coalesce(v_handle, 'user-' || _uid::text);

  insert into public.banned_users
    (username, user_id, reason, banned_by, banned_at, is_permanent, auto, kind)
  values
    (v_username, _uid, v_reason, 'Auto Ban', now(), true, true, 'auto')
  on conflict (username) do update
    set user_id      = coalesce(excluded.user_id, public.banned_users.user_id),
        reason       = excluded.reason,
        banned_by    = 'Auto Ban',
        banned_at    = coalesce(public.banned_users.banned_at, excluded.banned_at),
        is_permanent = true,
        auto         = true,
        kind         = coalesce(public.banned_users.kind, 'auto');

  -- Keep the profile flag in sync for any screen that reads it directly.
  begin
    update public.profiles
       set is_banned = true,
           ban_reason = v_reason,
           banned_by  = 'Auto Ban'
     where id = _uid;
  exception when others then
    raise warning 'safety_ban_account: profile flag failed for % (%): %',
      _uid, sqlstate, sqlerrm;
  end;

  return 'banned';
end
$$;

revoke all on function public.safety_ban_account(uuid, text, text) from public, anon, authenticated;
grant execute on function public.safety_ban_account(uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Check the account every time one of its videos is hidden
-- ---------------------------------------------------------------------------
create or replace function public.safety_account_ban_check()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner    uuid;
  v_strikes  int;
  v_reason   text;
begin
  -- Only when this row just became hidden.
  if new.hidden_at is null or old.hidden_at is not null then
    return null;
  end if;

  -- Do not count the ban's own takedowns.
  if coalesce(new.hidden_reason, '') = 'Author banned' then
    return null;
  end if;

  -- Recursion guard: the ban hides content, which fires this trigger again.
  if coalesce(current_setting('coolerup.account_ban', true), '') = 'on' then
    return null;
  end if;

  v_owner := coalesce(new.user_id, public.safety_owner_id_for('video', to_jsonb(new)));
  if v_owner is null then
    return null;
  end if;

  v_strikes := public.safety_account_strikes(v_owner);

  if v_strikes < public.safety_ban_threshold() then
    return null;
  end if;

  perform set_config('coolerup.account_ban', 'on', true);

  v_reason := 'Auto Ban: ' || v_strikes || ' videos removed';

  begin
    perform public.safety_ban_account(v_owner, v_reason, new.username);
  exception when others then
    raise warning 'account ban check: could not ban % (%): %',
      v_owner, sqlstate, sqlerrm;
  end;

  perform set_config('coolerup.account_ban', 'off', true);
  return null;
end
$$;

revoke all on function public.safety_account_ban_check() from public, anon, authenticated;
grant execute on function public.safety_account_ban_check() to service_role;

drop trigger if exists videos_account_ban_check on public.videos;
create trigger videos_account_ban_check
  after update on public.videos
  for each row
  execute function public.safety_account_ban_check();

-- ---------------------------------------------------------------------------
-- 5. Retroactive: ban accounts that already have enough strikes
-- ---------------------------------------------------------------------------
create or replace function public.safety_account_ban_sweep()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_threshold int := public.safety_ban_threshold();
  v_row       record;
  v_banned    int := 0;
  v_checked   int := 0;
begin
  for v_row in
    select v.user_id as uid,
           min(v.username) as handle,
           count(distinct v.id) as strikes
      from public.videos v
     where v.user_id is not null
       and v.hidden_at is not null
       and coalesce(v.hidden_reason, '') like 'Auto Ban:%'
       and coalesce(v.hidden_reason, '') <> 'Author banned'
     group by v.user_id
    having count(distinct v.id) >= v_threshold
  loop
    v_checked := v_checked + 1;

    begin
      if public.safety_ban_account(
           v_row.uid,
           'Auto Ban: ' || v_row.strikes || ' videos removed',
           v_row.handle
         ) = 'banned' then
        v_banned := v_banned + 1;
      end if;
    exception when others then
      raise warning 'account ban sweep: % (%): %', v_row.uid, sqlstate, sqlerrm;
    end;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'threshold', v_threshold,
    'checked', v_checked,
    'banned', v_banned
  );
end
$$;

revoke all on function public.safety_account_ban_sweep() from public, anon, authenticated;
grant execute on function public.safety_account_ban_sweep() to service_role;

-- ---------------------------------------------------------------------------
-- 6. Run it once now
-- ---------------------------------------------------------------------------
do $$
declare
  v_result jsonb;
begin
  begin
    v_result := public.safety_account_ban_sweep();
    raise notice 'account ban sweep: %', v_result;
  exception when others then
    raise warning 'account ban sweep failed (%): %', sqlstate, sqlerrm;
  end;
end
$$;
