-- ===========================================================================
-- 20261328000000 · DELETE MESSAGES (DM + CONVERSATION + DATING CHAT)
--
-- 1. Ensures direct_messages soft/hard delete columns & policies are present.
-- 2. Re-asserts delete_dm_message(uuid) and adds delete_dm_conversation(text).
-- 3. Enables authenticated users to delete their own dating_messages rows.
-- ===========================================================================

alter table public.direct_messages add column if not exists deleted_by_sender boolean not null default false;
alter table public.direct_messages add column if not exists deleted_by_recipient boolean not null default false;

grant select, insert, delete on public.direct_messages to authenticated;

drop policy if exists "dm read own" on public.direct_messages;
create policy "dm read own"
  on public.direct_messages for select
  to authenticated
  using (
    (auth.uid() = from_id and not coalesce(deleted_by_sender, false))
    or (auth.uid() = to_id and not coalesce(deleted_by_recipient, false))
  );

drop policy if exists "dm delete own" on public.direct_messages;
create policy "dm delete own"
  on public.direct_messages for delete
  to authenticated
  using (auth.uid() = from_id);

create or replace function public.delete_dm_message(_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _row public.direct_messages%rowtype;
begin
  if _uid is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  select * into _row
  from public.direct_messages
  where id = _message_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Message not found');
  end if;

  if _row.from_id = _uid then
    delete from public.direct_messages where id = _message_id;
    return jsonb_build_object('ok', true, 'mode', 'deleted');
  end if;

  if _row.to_id = _uid then
    update public.direct_messages
    set deleted_by_recipient = true
    where id = _message_id;
    return jsonb_build_object('ok', true, 'mode', 'hidden_for_recipient');
  end if;

  return jsonb_build_object('ok', false, 'error', 'Forbidden');
end;
$$;

revoke all on function public.delete_dm_message(uuid) from public;
grant execute on function public.delete_dm_message(uuid) to authenticated, service_role;

create or replace function public.delete_dm_conversation(_other_handle text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  _uid uuid := auth.uid();
  _clean_other text := lower(regexp_replace(coalesce(_other_handle, ''), '^@+', ''));
begin
  if _uid is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  if _clean_other = '' then
    return jsonb_build_object('ok', false, 'error', 'Missing handle');
  end if;

  delete from public.direct_messages
  where from_id = _uid
    and lower(to_username) = _clean_other;

  update public.direct_messages
  set deleted_by_recipient = true
  where to_id = _uid
    and lower(from_username) = _clean_other
    and not coalesce(deleted_by_recipient, false);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.delete_dm_conversation(text) from public;
grant execute on function public.delete_dm_conversation(text) to authenticated, service_role;

do $$
begin
  if to_regclass('public.dating_messages') is not null then
    grant delete on public.dating_messages to authenticated;
    execute 'drop policy if exists "dating_messages delete own" on public.dating_messages';
    execute 'create policy "dating_messages delete own" on public.dating_messages for delete to authenticated using (sender_id = auth.uid())';
  end if;
end
$$;

notify pgrst, 'reload schema';
