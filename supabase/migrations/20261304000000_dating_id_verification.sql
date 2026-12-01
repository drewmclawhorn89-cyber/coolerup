-- ===========================================================================
-- 20261304000000 · DATING REAL-ID VERIFICATION GATE (matches 18+ videos)
--
-- Requires BOTH:
--   1. Account birthday (`public.profiles.birthday`) is 18 or older, AND
--   2. Government ID + selfie approved (`public.age_verifications.status = 'approved'`).
-- ===========================================================================

create or replace function public.is_age_verified_adult(_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    _user_id is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = _user_id
        and p.birthday is not null
        and p.birthday <= (current_date - interval '18 years')::date
    )
    and exists (
      select 1
      from public.age_verifications v
      where v.user_id = _user_id
        and v.status = 'approved'
    );
$$;

revoke all on function public.is_age_verified_adult(uuid) from public, anon;
grant execute on function public.is_age_verified_adult(uuid) to authenticated;

drop policy if exists "dating_profiles read active or own" on public.dating_profiles;
create policy "dating_profiles read active or own"
  on public.dating_profiles for select
  to authenticated
  using ((paused = false or auth.uid() = user_id) and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_profiles insert own" on public.dating_profiles;
create policy "dating_profiles insert own"
  on public.dating_profiles for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_profiles update own" on public.dating_profiles;
create policy "dating_profiles update own"
  on public.dating_profiles for update
  to authenticated
  using (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()))
  with check (auth.uid() = user_id and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_swipes read own or incoming likes" on public.dating_swipes;
create policy "dating_swipes read own or incoming likes"
  on public.dating_swipes for select
  to authenticated
  using (
    (auth.uid() = from_user_id or (auth.uid() = to_user_id and action = 'like'))
    and public.is_age_verified_adult(auth.uid())
  );

drop policy if exists "dating_swipes insert own" on public.dating_swipes;
create policy "dating_swipes insert own"
  on public.dating_swipes for insert
  to authenticated
  with check (
    auth.uid() = from_user_id
    and from_user_id <> to_user_id
    and public.is_age_verified_adult(auth.uid())
  );

drop policy if exists "dating_matches read participants" on public.dating_matches;
create policy "dating_matches read participants"
  on public.dating_matches for select
  to authenticated
  using ((auth.uid() = user_a or auth.uid() = user_b) and public.is_age_verified_adult(auth.uid()));

drop policy if exists "dating_messages read match participants" on public.dating_messages;
create policy "dating_messages read match participants"
  on public.dating_messages for select
  to authenticated
  using (
    public.is_age_verified_adult(auth.uid())
    and exists (
      select 1
      from public.dating_matches m
      where m.id = dating_messages.match_id
        and (m.user_a = auth.uid() or m.user_b = auth.uid())
    )
  );

drop policy if exists "dating_messages insert match participants" on public.dating_messages;
create policy "dating_messages insert match participants"
  on public.dating_messages for insert
  to authenticated
  with check (
    auth.uid() = sender_id
    and public.is_age_verified_adult(auth.uid())
    and exists (
      select 1
      from public.dating_matches m
      where m.id = dating_messages.match_id
        and (m.user_a = auth.uid() or m.user_b = auth.uid())
    )
  );

create or replace function public.record_dating_swipe(
  _to_user_id uuid,
  _action text,
  _note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_low uuid;
  v_high uuid;
  v_match_id uuid;
  v_reciprocal boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to use Dating.');
  end if;

  if not public.is_age_verified_adult(v_uid) then
    return jsonb_build_object('ok', false, 'error', 'Verify your ID (18+) to use Coolerup Dating.');
  end if;

  if _to_user_id is null or _to_user_id = v_uid then
    return jsonb_build_object('ok', false, 'error', 'Invalid profile target.');
  end if;

  if _action not in ('like', 'pass', 'secret_crush') then
    return jsonb_build_object('ok', false, 'error', 'Invalid swipe action.');
  end if;

  insert into public.dating_swipes (from_user_id, to_user_id, action, note)
  values (v_uid, _to_user_id, _action, nullif(btrim(coalesce(_note, '')), ''))
  on conflict (from_user_id, to_user_id)
  do update set
    action = excluded.action,
    note = coalesce(excluded.note, public.dating_swipes.note),
    created_at = now();

  if _action in ('like', 'secret_crush') then
    select exists (
      select 1
      from public.dating_swipes s
      where s.from_user_id = _to_user_id
        and s.to_user_id = v_uid
        and s.action in ('like', 'secret_crush')
    ) into v_reciprocal;

    if v_reciprocal then
      v_low := least(v_uid, _to_user_id);
      v_high := greatest(v_uid, _to_user_id);
      insert into public.dating_matches (user_a, user_b)
      values (v_low, v_high)
      on conflict (user_a, user_b) do nothing
      returning id into v_match_id;

      if v_match_id is null then
        select m.id into v_match_id
        from public.dating_matches m
        where m.user_a = v_low and m.user_b = v_high
        limit 1;
      end if;

      return jsonb_build_object('ok', true, 'matched', true, 'match_id', v_match_id);
    end if;
  end if;

  return jsonb_build_object('ok', true, 'matched', false, 'match_id', null);
end;
$$;

revoke all on function public.record_dating_swipe(uuid, text, text) from public;
grant execute on function public.record_dating_swipe(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
