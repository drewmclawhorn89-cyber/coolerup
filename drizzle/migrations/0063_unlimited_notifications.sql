-- Remove the follow-relationship restriction on notifications so anyone
-- can notify anyone (likes, comments, reposts, follows, messages, gifts)
-- with no relationship or count limit.

create or replace function public.can_notify(_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select _target is not null and auth.uid() is not null;
$$;

revoke all on function public.can_notify(uuid) from public;
revoke all on function public.can_notify(uuid) from anon;
grant execute on function public.can_notify(uuid) to authenticated;

do $$
begin
  if to_regclass('public.notifications') is not null then
    drop policy if exists "notifs insert as actor" on public.notifications;
    drop policy if exists "notifs insert all" on public.notifications;
    create policy "notifs insert as actor" on public.notifications
      for insert to authenticated
      with check (
        actor_user_id = auth.uid()
        and public.can_notify(target_user_id)
      );
  end if;
end;
$$;

notify pgrst, 'reload schema';
