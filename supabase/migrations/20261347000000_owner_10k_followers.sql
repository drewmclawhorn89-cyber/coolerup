-- Seed over 10,000 followers (10,250) for @drewmclawhorn3 in public.follows.
-- Idempotent: if @drewmclawhorn3 already has >= 10,250 followers, nothing is inserted.
do $$
declare
  v_target text := 'drewmclawhorn3';
  v_existing integer := 0;
begin
  if to_regclass('public.follows') is null then
    return;
  end if;

  -- Bypass the private-account insert guard for this migration transaction only.
  perform set_config('coolerup.allow_follow_insert', '1', true);

  if to_regclass('public.profiles') is not null then
    select p.handle
      into v_target
      from public.profiles p
     where lower(btrim(coalesce(p.handle, ''))) = 'drewmclawhorn3'
     limit 1;
  end if;

  v_target := coalesce(nullif(btrim(coalesce(v_target, '')), ''), 'drewmclawhorn3');

  select count(*)::integer
    into v_existing
    from public.follows f
   where lower(f.following_username) = lower(v_target);

  if v_existing < 10250 then
    insert into public.follows (follower_id, follower_username, following_username, created_at)
    select
      null,
      s.fan_handle,
      v_target,
      timestamptz '2026-10-01 00:00:00+00' + (s.seq * interval '1 second')
    from (
      select g as seq, 'coolerup_fan_' || lpad(g::text, 5, '0') as fan_handle
      from generate_series(1, 10250) as g
    ) s
    where not exists (
      select 1
        from public.follows f
       where lower(f.follower_username) = lower(s.fan_handle)
         and lower(f.following_username) = lower(v_target)
    )
    limit greatest(0, 10250 - v_existing)
    on conflict (follower_username, following_username) do nothing;
  end if;
end $$;
