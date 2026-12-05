create or replace function public.guard_user_subscription_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' then
    return new;
  end if;
  if new.status = 'active' then
    raise exception 'Plans are activated only after payment.' using errcode = '42501';
  end if;
  if new.status = 'trialing' then
    if tg_op = 'INSERT' then
      if new.expires_at is null or new.expires_at > now() + interval '31 days' then
        raise exception 'Invalid trial length.' using errcode = '42501';
      end if;
      if exists (select 1 from public.user_subscriptions s where s.user_id = new.user_id) then
        raise exception 'This account already used its trial.' using errcode = '42501';
      end if;
    else
      if old.status is distinct from 'trialing'
         or new.plan_id is distinct from old.plan_id
         or new.expires_at is null
         or (old.expires_at is not null and new.expires_at > old.expires_at) then
        raise exception 'Trials cannot be extended or restarted.' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_user_subscription_write on public.user_subscriptions;
create trigger guard_user_subscription_write before insert or update on public.user_subscriptions
for each row execute function public.guard_user_subscription_write();

alter table public.parent_controls add column if not exists kids_mode_active boolean not null default false;

create or replace function public._parent_pin_ok(_pin text, _hash text)
returns boolean language plpgsql immutable set search_path = public, extensions as $$
declare parts text[];
begin
  if _hash is null or _pin is null or _pin !~ '^[0-9]{4}$' then return false; end if;
  parts := string_to_array(_hash, ':');
  if array_length(parts, 1) <> 3 or parts[1] <> 'v1' then return false; end if;
  return encode(extensions.digest('coolerup-kids-pin:' || parts[2] || ':' || _pin, 'sha256'), 'hex') = parts[3];
end $$;
revoke execute on function public._parent_pin_ok(text, text) from public, anon, authenticated;

create or replace function public.parent_controls_get()
returns table(has_pin boolean, age_group text, time_limit_minutes integer, blocked_video_ids text[], blocked_creators text[], kids_mode_active boolean, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select pc.pin_hash is not null, pc.age_group, pc.time_limit_minutes, pc.blocked_video_ids::text[], pc.blocked_creators::text[], pc.kids_mode_active, pc.updated_at
  from public.parent_controls pc where pc.user_id = auth.uid();
$$;

create or replace function public.parent_pin_set(p_current_pin text, p_new_pin text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := auth.uid(); v_row public.parent_controls; v_salt text;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4}$' then raise exception 'Enter a 4-digit Parent PIN.' using errcode = '22023'; end if;
  select * into v_row from public.parent_controls where user_id = v_uid for update;
  if found and v_row.pin_hash is not null and not public._parent_pin_ok(p_current_pin, v_row.pin_hash) then
    raise exception 'Current Parent PIN is incorrect.' using errcode = '42501';
  end if;
  v_salt := encode(extensions.gen_random_bytes(12), 'hex');
  insert into public.parent_controls(user_id, pin_hash, updated_at)
  values (v_uid, 'v1:' || v_salt || ':' || encode(extensions.digest('coolerup-kids-pin:' || v_salt || ':' || p_new_pin, 'sha256'), 'hex'), now())
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, updated_at = now();
  return true;
end $$;

create or replace function public.parent_pin_check(p_pin text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public._parent_pin_ok(p_pin, pin_hash) from public.parent_controls where user_id = auth.uid()), false);
$$;

create or replace function public.kids_mode_set(p_pin text, p_active boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_hash text;
begin
  select pin_hash into v_hash from public.parent_controls where user_id = auth.uid();
  if not public._parent_pin_ok(p_pin, v_hash) then
    raise exception 'Wrong Parent PIN.' using errcode = '42501';
  end if;
  update public.parent_controls set kids_mode_active = p_active, updated_at = now() where user_id = auth.uid();
  return p_active;
end $$;

create or replace function public.parent_controls_update(p_age_group text, p_time_limit_minutes integer, p_blocked_video_ids text[], p_blocked_creators text[])
returns boolean language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if exists (select 1 from public.parent_controls where user_id = v_uid and kids_mode_active) then
    raise exception 'Exit Kids Mode with the Parent PIN to change controls.' using errcode = '42501';
  end if;
  insert into public.parent_controls(user_id, age_group, time_limit_minutes, blocked_video_ids, blocked_creators, updated_at)
  values (v_uid, p_age_group, p_time_limit_minutes, coalesce(p_blocked_video_ids, '{}'), coalesce(p_blocked_creators, '{}'), now())
  on conflict (user_id) do update set age_group = excluded.age_group, time_limit_minutes = excluded.time_limit_minutes,
    blocked_video_ids = excluded.blocked_video_ids, blocked_creators = excluded.blocked_creators, updated_at = now();
  return true;
end $$;

revoke execute on function public.parent_controls_get(), public.parent_pin_set(text, text), public.parent_pin_check(text), public.kids_mode_set(text, boolean), public.parent_controls_update(text, integer, text[], text[]) from public, anon;
grant execute on function public.parent_controls_get(), public.parent_pin_set(text, text), public.parent_pin_check(text), public.kids_mode_set(text, boolean), public.parent_controls_update(text, integer, text[], text[]) to authenticated;

drop policy if exists "parent_controls insert own" on public.parent_controls;
drop policy if exists "parent_controls update own" on public.parent_controls;
revoke insert, update on public.parent_controls from authenticated, anon;
revoke select on public.parent_controls from anon, authenticated;

create or replace function public.guard_full_video_owner()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and new.user_id is distinct from old.user_id then
    raise exception 'A video''s creator cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_full_video_owner on public.full_videos;
create trigger guard_full_video_owner before update on public.full_videos
for each row execute function public.guard_full_video_owner();

drop policy if exists "videos_insert_anyone" on public.videos;
create policy "videos insert own" on public.videos for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "full_videos_insert_anyone" on public.full_videos;
create policy "full videos insert own" on public.full_videos for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "profiles_insert_anyone" on public.profiles;
drop policy if exists "Anyone can insert DM" on public.direct_messages;
drop policy if exists "direct_messages_insert_anyone" on public.direct_messages;
drop policy if exists "Anyone can update DM" on public.direct_messages;
create policy "dm participants update" on public.direct_messages for update to authenticated
  using (auth.uid() = from_id or auth.uid() = to_id) with check (auth.uid() = from_id or auth.uid() = to_id);

drop policy if exists "likes readable signed in" on public.likes;

drop policy if exists "full video likes signed in" on public.full_video_likes;
create policy "full video likes on visible videos" on public.full_video_likes for select to anon, authenticated
  using (user_id = auth.uid() or exists (select 1 from public.full_videos f where f.id = full_video_likes.video_id));

drop policy if exists "signed-in read comment likes" on public.comment_likes;
create policy "comment likes on visible comments" on public.comment_likes for select to anon, authenticated
  using (user_id = auth.uid() or exists (select 1 from public.comments c where c.id = comment_likes.comment_id));

drop policy if exists "signed-in read full video comment likes" on public.full_video_comment_likes;
create policy "full video comment likes on visible comments" on public.full_video_comment_likes for select to anon, authenticated
  using (user_id = auth.uid() or exists (select 1 from public.full_video_comments c where c.id = full_video_comment_likes.comment_id));

drop policy if exists "signed-in read story likes" on public.story_likes;
create policy "story likes own or story owner" on public.story_likes for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.stories s where s.id = story_likes.story_id and s.user_id = auth.uid()));

drop policy if exists "signed-in read live mods" on public.live_mods;
create policy "live mods for host mods and self" on public.live_mods for select to authenticated
  using (user_id = auth.uid() or live_id = auth.uid()::text or public.is_live_mod(live_id, auth.uid()));
drop policy if exists "signed-in read live mutes" on public.live_mutes;
create policy "live mutes for host mods and self" on public.live_mutes for select to authenticated
  using (user_id = auth.uid() or live_id = auth.uid()::text or public.is_live_mod(live_id, auth.uid()));
drop policy if exists "signed-in read live guests" on public.live_guests;
create policy "live guests on stage or own" on public.live_guests for select to authenticated
  using (is_active = true or user_id = auth.uid() or live_id = auth.uid()::text);

drop policy if exists "user_settings_read" on public.user_settings;
create policy "user_settings read own" on public.user_settings for select to authenticated using (auth.uid() = user_id);
revoke select on public.user_settings from anon;
create or replace function public.public_account_settings(p_ids uuid[])
returns table(user_id uuid, settings jsonb)
language sql stable security definer set search_path = public as $$
  select s.user_id, jsonb_strip_nulls(jsonb_build_object(
    'allow-download', s.settings -> 'allow-download',
    'suggest-account', s.settings -> 'suggest-account'))
  from public.user_settings s where s.user_id = any(p_ids[1:200]);
$$;
grant execute on function public.public_account_settings(uuid[]) to anon, authenticated;

drop policy if exists "Public approved badges" on public.account_verification_badges;
create policy "Badges of non-banned accounts" on public.account_verification_badges for select to anon, authenticated
  using (not public.account_is_banned(user_id));
drop policy if exists "Public creator subscription offers" on public.creator_subscription_settings;
create policy "Creator offers of non-banned creators" on public.creator_subscription_settings for select to anon, authenticated
  using (creator_id = auth.uid() or (enabled and not public.account_is_banned(creator_id)));

create index if not exists full_videos_video_url_idx on public.full_videos (video_url);
create index if not exists profiles_avatar_url_idx on public.profiles (avatar_url);

create or replace function public.can_read_video_object(_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from public.full_videos f
    where f.video_url = 'storage:' || _name
      and coalesce(f.is_paid, false)
      and f.user_id is distinct from auth.uid()
      and not public.has_role(auth.uid(), 'admin')
      and not exists (select 1 from public.video_purchases p where p.video_id = f.id and p.buyer_id = auth.uid())
  );
$$;
create or replace function public.can_read_avatar_object(_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select (storage.foldername(_name))[1] = auth.uid()::text
    or exists (select 1 from public.profiles p
               where (p.avatar_url = 'avatars:' || _name or p.cover_url = 'avatars:' || _name)
                 and not public.account_is_banned(p.id));
$$;
grant execute on function public.can_read_video_object(text), public.can_read_avatar_object(text) to anon, authenticated;

drop policy if exists "anyone reads video and avatar files" on storage.objects;
drop policy if exists "signed-in read avatars" on storage.objects;
create policy "read unlocked video files" on storage.objects for select to anon, authenticated
  using (bucket_id = 'videos' and public.can_read_video_object(name));
create policy "read avatars of visible profiles" on storage.objects for select to anon, authenticated
  using (bucket_id = 'avatars' and public.can_read_avatar_object(name));
drop policy if exists "signed in read media buckets" on storage.objects;
create policy "signed in read media buckets" on storage.objects for select to authenticated
  using (bucket_id = any (array['groups', 'marketplace', 'gifs']) and auth.uid() is not null);