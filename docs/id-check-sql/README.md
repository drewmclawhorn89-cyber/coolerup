# ID check SQL — how to apply it

`0051_self_contained_split_id_checks.sql` is the **only** file you need to paste
into the Supabase / Lovable SQL editor. It is self-contained and idempotent:

- it creates every object it depends on, so it works even if migrations
  0044–0049 were never applied to that database;
- it can be run more than once without error;
- it uses a single level of dollar-quoting, so editors that split on `;` do not
  mangle the function bodies.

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

## What it guarantees

| Check | Table | Grants |
| --- | --- | --- |
| 16+ account ID | `public.age_verifications` | account access only |
| 18+ adult ID | `public.adult_verifications` | 18+ videos and Dating only |

`account_id_approved()` reads `age_verifications` only.
`adult_id_approved()` reads `adult_verifications` only.
`is_age_verified_adult()` (Dating RLS, `record_dating_swipe`) requires an 18+
profile birthday **and** `adult_id_approved()`.
