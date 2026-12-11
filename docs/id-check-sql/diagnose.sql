-- ============================================================================
-- DIAGNOSTIC (READ-ONLY). Run this first if the migration fails.
-- It changes nothing. Copy the output back so the exact gap is visible.
-- ============================================================================

\echo '=== 1. Which of the expected tables exist? ==='
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in ('age_verifications','adult_verifications','profiles',
                    'bot_accounts','user_roles')
order by c.relname;

\echo '=== 2. Columns on age_verifications (id_date_of_birth is the one 0050 needs) ==='
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'age_verifications'
order by ordinal_position;

\echo '=== 2b. Columns on adult_verifications (empty = table missing) ==='
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'adult_verifications'
order by ordinal_position;

\echo '=== 3. Which of the expected functions exist? ==='
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'id_check_started_at','account_id_required','has_role',
    'account_id_approved','adult_id_approved','is_age_verified_adult',
    'my_age_verification','my_adult_verification','my_account_access',
    'submit_age_verification','submit_adult_verification',
    'admin_age_verifications','admin_adult_verifications',
    'admin_review_age_verification','admin_review_adult_verification'
  )
order by p.proname;

\echo '=== 4. Return signature of my_account_access (must have 13 columns) ==='
select pg_get_function_result(p.oid) as returns
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'my_account_access';

\echo '=== 5. Do the Supabase roles exist? ==='
select rolname from pg_roles where rolname in ('anon','authenticated','service_role');

\echo '=== 6. Anything still depending on my_account_access()? ==='
select distinct
       coalesce(dep_view.relname, dep_tbl.relname) as dependent_object,
       case dep_tbl.relkind when 'r' then 'table' when 'v' then 'view'
            when 'm' then 'matview' when 'i' then 'index' else dep_tbl.relkind::text end as kind
from pg_depend d
join pg_proc p on p.oid = d.refobjid
join pg_namespace n on n.oid = p.pronamespace
left join pg_rewrite r on r.oid = d.objid
left join pg_class dep_view on dep_view.oid = r.ev_class
left join pg_class dep_tbl on dep_tbl.oid = d.objid
where n.nspname = 'public'
  and p.proname = 'my_account_access'
  and (dep_view.relname is not null or dep_tbl.relkind in ('r','v','m'));

\echo '=== 7. Row counts (sanity, no PII) ==='
select 'age_verifications' as t, count(*) from public.age_verifications
union all
select 'adult_verifications', count(*) from public.adult_verifications
where exists (select 1 from information_schema.tables
              where table_schema='public' and table_name='adult_verifications');
