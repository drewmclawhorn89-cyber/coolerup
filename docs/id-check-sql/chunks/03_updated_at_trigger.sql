-- STEP 3 of 14: Keep updated_at honest
-- Run this file on its own, wait for "Success", then run the next one.

-- PART 3. Keep updated_at honest
-- ---------------------------------------------------------------------------
create or replace function public.touch_adult_verification()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists adult_verifications_touch on public.adult_verifications;
create trigger adult_verifications_touch
  before update on public.adult_verifications
  for each row execute function public.touch_adult_verification();


-- ---------------------------------------------------------------------------
