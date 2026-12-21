alter table public.sounds add column if not exists apple_music_url text;

alter table public.sounds drop constraint if exists sounds_source_check;
alter table public.sounds
  add constraint sounds_source_check check (source in ('own', 'youtube', 'apple'));

create index if not exists sounds_apple_music_url_idx
  on public.sounds (apple_music_url);
