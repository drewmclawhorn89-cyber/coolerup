# ID check SQL — how to apply it

Paste these two files into the Supabase / Lovable SQL editor, **in this order**:

1. `0051_self_contained_split_id_checks.sql` — splits the 16+ account check
   from the 18+ adult check.
2. `0052_uk_only_16_plus_account_check.sql` — scopes the 16+ account check to
   the United Kingdom only.

If you already ran `0051`, you only need `0052`. Both files are self-contained
and idempotent:

- they create every object they depend on, so they work even if migrations
  0044–0049 were never applied to that database;
- they can be run more than once without error;
- they use a single level of dollar-quoting, so editors that split on `;` do
  not mangle the function bodies.

## Why 0050 failed

`0050_split_16_and_18_id_checks.sql` assumed the 16+ schema was already in
place. On a database that had not run 0044–0049 it died at the backfill with:

```
ERROR: column v.id_date_of_birth does not exist
```

and, because the SQL editor runs the script as one unit, nothing was applied.
`0051` removes that assumption: it creates `age_verifications` and adds any
missing columns before touching them.

## If it still fails

1. Run `diagnose.sql` (read-only, changes nothing) and send the output back.
   It reports which tables, columns, functions and roles exist, the return
   signature of `my_account_access()`, and anything still depending on it.
2. Or run the files in `chunks/` one at a time in numeric order. The first file
   that errors tells you exactly which step is the problem.

## Where each check applies

| Check | Table | Applies in | Grants |
| --- | --- | --- | --- |
| 16+ account ID | `public.age_verifications` | **United Kingdom only** | account access only |
| 18+ adult ID | `public.adult_verifications` | everywhere | 18+ videos and Dating only |

`public.account_id_required(_uid)` returns true exactly when the account has
been seen in `GB` (`public.account_access_regions.country_code = 'GB'`). The
region row is written server-side from the hosting edge's country metadata, so
a user cannot claim to be outside the UK to skip the check. No recorded
location means the 16+ check does not apply.

The 18+ adult check is **not** location-scoped: it still applies to every
account everywhere.

## What it guarantees

`account_id_approved()` reads `age_verifications` only.
`adult_id_approved()` reads `adult_verifications` only.
`is_age_verified_adult()` (Dating RLS, `record_dating_swipe`) requires an 18+
profile birthday **and** `adult_id_approved()`.
