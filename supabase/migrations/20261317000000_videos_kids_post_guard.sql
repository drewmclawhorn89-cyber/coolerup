-- ===========================================================================
-- 20261317000000 · KIDS SAFETY GUARD FOR CREATOR-SELECTED KIDS MODE POSTS
--
-- Strictly additive. Safe whether or not optional columns exist on `videos`.
-- Lets anyone choose "Send to Coolerup Kids" when posting a video while
-- enforcing server-side safety checks on `public.videos` so 18+, paid,
-- external TikTok, links, or unsafe captions/usernames can never enter Kids Mode.
-- ===========================================================================

alter table public.videos
  add column if not exists kid_safe boolean not null default false;

alter table public.videos
  add column if not exists kid_age_group text not null default 'all';

create or replace function public.enforce_videos_kids_safety()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  row_json jsonb := to_jsonb(new);
  combined text;
begin
  -- Normalize kid_age_group to allowed values.
  if new.kid_age_group is null or new.kid_age_group not in ('all', 'younger', 'older', 'tween') then
    new.kid_age_group := 'all';
  end if;

  if coalesce(new.kid_safe, false) = false then
    new.kid_safe := false;
    return new;
  end if;

  -- Never allow mature, paid, external TikTok, external-watermarked, or hidden videos in Kids Mode.
  if coalesce((row_json->>'is_mature')::boolean, false)
     or coalesce((row_json->>'is_paid')::boolean, false)
     or coalesce((row_json->>'is_tiktok')::boolean, false)
     or coalesce((row_json->>'hidden')::boolean, false)
     or coalesce((row_json->>'has_external_watermark')::boolean, false)
     or coalesce(row_json->>'video_url', '') ~* '(tiktok\.com|youtube\.com|youtu\.be|instagram\.com|vimeo\.com)'
  then
    new.kid_safe := false;
    return new;
  end if;

  -- Server-side Kids Filter for unsafe words or external links in caption/username.
  combined := coalesce(row_json->>'caption', '') || ' ' || coalesce(row_json->>'username', '');
  if combined ~* '(https?://|www\.|link\s+in\s+bio|cash\s?app|venmo|paypal|only\s*fans|telegram|t\.me/|discord\.gg|crypto\s*giveaway|free\s+money|dm\s+me\s+for)'
     or combined ~* '\m(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|dick\w*|pussy|whore\w*|slut\w*|motherfucker\w*|stfu|wtf|bullshit|jackass|dumbass|nude|nudes|naked|nsfw|18\+|onlyfans|porn\w*|sex\w*|lingerie|stripper|stripping|thirst\s?trap|horny|erotic\w*|fetish\w*|kink\w*|boobs|tits|booty|hooker|escort|murder\w*|shoot(?:ing|er)?|gunshot|stab(?:bing|bed)?|gore|gory|decapitat\w*|behead\w*|tortur\w*|bloodbath|homicide|massacre|jumpscare\w*|horror|nightmare\w*|demon(?:ic)?|satan(?:ic)?|creepypasta|slenderman|possessed|dating|tinder|hinge|bumble|hookup|alcohol|beer|wine|vodka|tequila|whiskey|bourbon|drunk|wasted|hangover|weed|marijuana|cannabis|cocaine|meth|heroin|fentanyl|vape|vaping|nicotine|cigarette|blunt|bong|suicid\w*|self[\s-]?harm|overdose|anorexi\w*|bulimi\w*)\M'
  then
    new.kid_safe := false;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_videos_kids_safety on public.videos;
create trigger trg_enforce_videos_kids_safety
  before insert or update
  on public.videos
  for each row
  execute function public.enforce_videos_kids_safety();

notify pgrst, 'reload schema';
