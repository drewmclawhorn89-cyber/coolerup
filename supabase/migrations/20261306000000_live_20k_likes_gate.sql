-- ===========================================================================
-- 20261306000000 · 20,000 LIKES REQUIREMENT TO GO LIVE
--
-- Strictly additive. No existing videos, likes, follows, comments, or profiles
-- are altered or deleted.
-- ===========================================================================

create or replace function public.user_total_likes(p_user_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_handle text;
  v_username text;
  v_total bigint := 0;
begin
  if p_user_id is null then
    return 0;
  end if;

  select p.handle, p.username
    into v_handle, v_username
    from public.profiles p
   where p.id = p_user_id
   limit 1;

  select coalesce(sum(coalesce(v.likes_count, 0)), 0)::bigint
    into v_total
    from public.videos v
   where coalesce(v.hidden, false) = false
     and (
       v.user_id = p_user_id
       or (v_handle is not null and lower(v.username) = lower(v_handle))
       or (v_username is not null and lower(v.username) = lower(v_username))
     );

  return greatest(0, coalesce(v_total, 0));
end;
$$;

revoke all on function public.user_total_likes(uuid) from public;
grant execute on function public.user_total_likes(uuid) to authenticated;

create or replace function public.get_go_live_eligibility()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_required bigint := 20000;
  v_likes bigint := 0;
begin
  if v_uid is null then
    return jsonb_build_object(
      'ok', false,
      'allowed', false,
      'likes_received', 0,
      'required_likes', v_required,
      'remaining_likes', v_required,
      'reason', 'auth_required'
    );
  end if;

  v_likes := public.user_total_likes(v_uid);

  return jsonb_build_object(
    'ok', true,
    'allowed', (v_likes >= v_required),
    'likes_received', v_likes,
    'required_likes', v_required,
    'remaining_likes', greatest(0, v_required - v_likes)
  );
end;
$$;

revoke all on function public.get_go_live_eligibility() from public;
grant execute on function public.get_go_live_eligibility() to anon, authenticated;

notify pgrst, 'reload schema';
