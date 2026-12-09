-- Rename a sound and keep videos.sound_name in sync atomically.
-- Only the sound owner (or an admin) may rename a sound.

create or replace function public.rename_sound(_sound_id uuid, _title text)
returns public.sounds
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.sounds%rowtype;
  clean_title text;
begin
  if auth.uid() is null then
    raise exception 'sign in required';
  end if;

  clean_title := nullif(btrim(left(coalesce(_title, ''), 140)), '');
  if clean_title is null then
    raise exception 'sound name cannot be empty';
  end if;

  select * into s from public.sounds where id = _sound_id;
  if not found then
    raise exception 'sound not found';
  end if;

  if s.user_id is distinct from auth.uid()
     and not public.is_admin()
     and not exists (
       select 1
       from public.videos v
       where v.id = s.original_video_id
         and v.user_id = auth.uid()
     ) then
    raise exception 'not your sound';
  end if;

  update public.sounds
     set title = clean_title
   where id = _sound_id
  returning * into s;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'videos'
      and column_name = 'sound_name'
  ) then
    update public.videos
       set sound_name = clean_title
     where sound_id = _sound_id;
  end if;

  return s;
end;
$$;

revoke all on function public.rename_sound(uuid, text) from public, anon;
grant execute on function public.rename_sound(uuid, text) to authenticated;

notify pgrst, 'reload schema';
