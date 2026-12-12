-- ============================================================================
-- 20261341000000 · ALLOW 13+ SIGNUP WORLDWIDE WHILE KEEPING THE UK AT 16+
-- ============================================================================

create or replace function public.enforce_min_signup_age()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _uk_required boolean := false;
begin
  if new.birthday is not null
     and (tg_op = 'INSERT' or new.birthday is distinct from old.birthday) then
    if to_regprocedure('public.account_id_required(uuid)') is not null then
      _uk_required := coalesce(public.account_id_required(new.id), false);
    elsif to_regclass('public.account_access_regions') is not null then
      select exists (
        select 1
        from public.account_access_regions r
        where r.user_id = new.id
          and r.country_code = 'GB'
      )
      into _uk_required;
    end if;

    if _uk_required then
      if new.birthday > (current_date - interval '16 years')::date then
        raise exception 'You must be at least 16 to use Coolerup';
      end if;
    else
      if new.birthday > (current_date - interval '13 years')::date then
        raise exception 'You must be at least 13 to use Coolerup';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_min_signup_age on public.profiles;
create trigger profiles_min_signup_age
  before insert or update of birthday on public.profiles
  for each row execute function public.enforce_min_signup_age();
