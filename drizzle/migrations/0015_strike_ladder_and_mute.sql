create or replace function public.am_strike_ladder()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := new.user_id;
  v_count int;
  v_level int;
  v_email text; v_phone text; d record;
  v_name text;
begin
  if v_uid is null or new.status <> 'hidden' or new.restored_at is not null
     or coalesce(new.reason,'') not like 'Auto Ban:%'
     or coalesce(new.reason,'') ilike '%author banned%' then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.status = 'hidden' and old.restored_at is null then
    return null; -- already counted
  end if;
  if public.is_owner_uid(v_uid) or public.has_role(v_uid, 'admin') then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtext('am_strike:' || v_uid::text));

  select count(*) into v_count from public.hidden_content h
   where h.user_id = v_uid and h.status = 'hidden' and h.restored_at is null
     and h.reason like 'Auto Ban:%' and h.reason not ilike '%author banned%';
  v_level := least(v_count, 3);
  v_name := coalesce(new.username, (select handle from public.profiles where id = v_uid));

  if not exists (select 1 from public.warnings w where w.user_id = v_uid and w.content_id = new.content_id) then
    insert into public.warnings (user_id, username, reason, content_id, content_type, level)
    values (v_uid, v_name, new.reason, new.content_id, new.content_type, v_level);
  end if;

  insert into public.user_strikes as s (user_id, username, strike_count, last_reason, last_content_type, last_content_id, muted_until, banned_at, is_permanent, updated_at)
  values (v_uid, v_name, v_count, new.reason, new.content_type, new.content_id,
          case when v_count = 2 then now() + interval '24 hours' end,
          case when v_count >= 3 then now() end, v_count >= 3, now())
  on conflict (user_id) do update set
    strike_count = excluded.strike_count, username = excluded.username,
    last_reason = excluded.last_reason, last_content_type = excluded.last_content_type,
    last_content_id = excluded.last_content_id,
    muted_until = case when excluded.strike_count = 2 then greatest(coalesce(s.muted_until, now()), now() + interval '24 hours') else s.muted_until end,
    banned_at = coalesce(s.banned_at, excluded.banned_at),
    is_permanent = s.is_permanent or excluded.is_permanent,
    updated_at = now();

  if v_count = 2 then
    update public.profiles set is_muted = true, mute_until = now() + interval '24 hours' where id = v_uid;
  end if;

  if v_count >= 3 then
    perform public.safety_ban_account(v_uid, 'Auto Ban: 3 strikes', v_name);
    select email, phone into v_email, v_phone from auth.users where id = v_uid;
    perform public.ban_identity('email', v_email, 'Auto Ban: 3 strikes', v_uid, v_name);
    perform public.ban_identity('phone', v_phone, 'Auto Ban: 3 strikes', v_uid, v_name);
    for d in select device_id from public.user_devices where user_id = v_uid loop
      perform public.ban_identity('device', d.device_id, 'Auto Ban: 3 strikes', v_uid, v_name);
    end loop;
  end if;
  return null;
end $$;

drop trigger if exists hidden_content_strike_ladder on public.hidden_content;
create trigger hidden_content_strike_ladder after insert or update on public.hidden_content
  for each row execute function public.am_strike_ladder();

-- Restoring content removes its strike.
create or replace function public.am_strike_recount()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is null then return null; end if;
  if (new.restored_at is not null and old.restored_at is null) or (new.status <> 'hidden' and old.status = 'hidden') then
    update public.user_strikes set strike_count = (
      select count(*) from public.hidden_content h where h.user_id = new.user_id and h.status = 'hidden'
        and h.restored_at is null and h.reason like 'Auto Ban:%' and h.reason not ilike '%author banned%'),
      updated_at = now()
    where user_id = new.user_id;
    update public.warnings set consumed = true where user_id = new.user_id and content_id = new.content_id;
  end if;
  return null;
end $$;
drop trigger if exists hidden_content_strike_recount on public.hidden_content;
create trigger hidden_content_strike_recount after update on public.hidden_content
  for each row execute function public.am_strike_recount();

create or replace function public.am_mute_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_until timestamptz;
begin
  if auth.uid() is null or public.is_owner_uid(auth.uid()) then return new; end if;
  select greatest(s.muted_until, p.mute_until) into v_until
    from public.profiles p left join public.user_strikes s on s.user_id = p.id where p.id = auth.uid();
  if v_until is not null and v_until > now() then
    raise exception 'You are muted until % for breaking Coolerup rules.', to_char(v_until at time zone 'UTC', 'Mon DD HH24:MI "UTC"')
      using errcode = 'P0001';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['comments','full_video_comments','videos','full_videos','direct_messages','messages','stories','group_posts','group_post_comments','dating_messages','gifs','marketplace_items','sounds'] loop
    if to_regclass('public.'||t) is not null then
      execute format('drop trigger if exists %I on public.%I', t||'_mute_guard', t);
      execute format('create trigger %I before insert on public.%I for each row execute function public.am_mute_guard()', t||'_mute_guard', t);
    end if;
  end loop;
end $$;

revoke execute on function public.am_strike_ladder() from public, anon, authenticated;
revoke execute on function public.am_strike_recount() from public, anon, authenticated;
revoke execute on function public.am_mute_guard() from public, anon, authenticated;