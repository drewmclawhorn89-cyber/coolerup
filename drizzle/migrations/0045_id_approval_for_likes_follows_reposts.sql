do $$
declare
  t text;
begin
  foreach t in array array['likes', 'follows', 'reposts', 'story_likes', 'saved_videos']
  loop
    execute format('drop policy if exists "id approved accounts only" on public.%I', t);
    execute format(
      'create policy "id approved accounts only" on public.%I as restrictive for insert to authenticated with check ((select public.account_id_approved((select auth.uid()))))',
      t
    );
  end loop;
end;
$$;