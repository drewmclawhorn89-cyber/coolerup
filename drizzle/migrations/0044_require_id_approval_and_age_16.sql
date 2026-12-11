create or replace function public.account_id_approved(_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _uid is not null and (
    public.has_role(_uid, 'admin')
    or exists (select 1 from public.bot_accounts b where b.user_id = _uid)
    or exists (
      select 1 from public.age_verifications v
      where v.user_id = _uid and v.status = 'approved'
    )
  );
$$;

revoke execute on function public.account_id_approved(uuid) from public, anon;
grant execute on function public.account_id_approved(uuid) to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array[
    'videos', 'full_videos', 'comments', 'full_video_comments', 'direct_messages',
    'messages', 'stories', 'gifs', 'group_posts', 'marketplace_items', 'sounds'
  ]
  loop
    execute format('drop policy if exists "id approved accounts only" on public.%I', t);
    execute format(
      'create policy "id approved accounts only" on public.%I as restrictive for insert to authenticated with check ((select public.account_id_approved((select auth.uid()))))',
      t
    );
  end loop;
end;
$$;

create or replace function public.my_account_access()
returns table(
  status text,
  document_type text,
  country text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  rejection_reason text,
  is_adult boolean,
  exempt boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(v.status, 'none'),
    v.document_type,
    v.country,
    v.submitted_at,
    v.reviewed_at,
    v.rejection_reason,
    coalesce(
      v.status = 'approved'
      and (
        v.id_date_of_birth is null
        or v.id_date_of_birth <= (current_date - interval '18 years')::date
      ),
      false
    ),
    (
      public.has_role(u.uid, 'admin')
      or exists (select 1 from public.bot_accounts b where b.user_id = u.uid)
    )
  from (select auth.uid() as uid) u
  left join public.age_verifications v on v.user_id = u.uid
  where u.uid is not null;
$$;

revoke execute on function public.my_account_access() from public, anon;
grant execute on function public.my_account_access() to authenticated, service_role;

create or replace function public.submit_age_verification(_document_type text, _document_path text, _selfie_path text, _country text default null::text, _id_date_of_birth date default null::date)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null then
    raise exception 'Sign in to verify your ID';
  end if;

  if _document_type not in ('drivers_license', 'passport', 'state_id', 'national_id') then
    raise exception 'Pick a valid ID type';
  end if;

  if _document_path is null or _selfie_path is null then
    raise exception 'Both an ID photo and a selfie are required';
  end if;
  if split_part(_document_path, '/', 1) <> _uid::text
     or split_part(_selfie_path, '/', 1) <> _uid::text then
    raise exception 'Those uploads do not belong to you';
  end if;

  if _id_date_of_birth is null then
    raise exception 'Add the date of birth shown on your ID';
  end if;
  if _id_date_of_birth > (current_date - interval '16 years')::date then
    raise exception 'You must be at least 16 to use Coolerup';
  end if;

  insert into public.age_verifications as v (
    user_id, status, document_type, document_path, selfie_path,
    country, id_date_of_birth, submitted_at, reviewed_at, reviewed_by,
    rejection_reason, updated_at
  )
  values (
    _uid, 'pending', _document_type, _document_path, _selfie_path,
    _country, _id_date_of_birth, now(), null, null, null, now()
  )
  on conflict (user_id) do update set
    status = 'pending',
    document_type = excluded.document_type,
    document_path = excluded.document_path,
    selfie_path = excluded.selfie_path,
    country = excluded.country,
    id_date_of_birth = excluded.id_date_of_birth,
    submitted_at = now(),
    reviewed_at = null,
    reviewed_by = null,
    rejection_reason = null,
    updated_at = now();

  return 'pending';
end;
$function$;

create or replace function public.admin_review_age_verification(_user_id uuid, _approve boolean, _reason text default null::text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  _uid uuid := auth.uid();
  _dob date;
begin
  if _uid is null or not public.has_role(_uid, 'admin') then
    return jsonb_build_object('ok', false, 'error', 'Admins only');
  end if;

  if _user_id is null then
    return jsonb_build_object('ok', false, 'error', 'Missing user');
  end if;

  if _approve then
    select v.id_date_of_birth into _dob
      from public.age_verifications v
     where v.user_id = _user_id;
    if _dob is not null and _dob > (current_date - interval '16 years')::date then
      return jsonb_build_object('ok', false, 'error', 'This ID shows someone under 16');
    end if;
  end if;

  update public.age_verifications
     set status = case when _approve then 'approved' else 'rejected' end,
         reviewed_at = now(),
         reviewed_by = _uid,
         rejection_reason = case
           when _approve then null
           else coalesce(nullif(trim(_reason), ''), 'The ID could not be verified')
         end,
         updated_at = now()
   where user_id = _user_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'No verification to review');
  end if;

  return jsonb_build_object('ok', true, 'status',
    case when _approve then 'approved' else 'rejected' end);
end;
$function$;

create or replace function public.enforce_min_signup_age()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.birthday is not null
     and (tg_op = 'INSERT' or new.birthday is distinct from old.birthday)
     and new.birthday > (current_date - interval '16 years')::date then
    raise exception 'You must be at least 16 to use Coolerup';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_min_signup_age on public.profiles;
create trigger profiles_min_signup_age
  before insert or update of birthday on public.profiles
  for each row execute function public.enforce_min_signup_age();