# Coolerup Safety Bot — the only setup that works

## Read this first

Your app is built by **Lovable**. Lovable builds from **its own copy of the project**.
It does **not** automatically pull `drewmclawhorn89-cyber/coolerup` from GitHub, and it
does **not** apply database migrations on its own.

That means every change I merged to `main` — the admin buttons, the sweep, the feed
filters, the server-side triggers — is sitting in **GitHub**, not in **your app**.
That is the entire reason the bot has looked broken. The code is real and it is tested,
but nothing has copied it into the app Lovable builds.

There are two halves, and **both** have to be done:

| Half | Where it lives | How it gets applied |
| --- | --- | --- |
| App code (buttons, filters, pages) | GitHub `main` | You tell Lovable to sync from GitHub |
| Database (tables, triggers, bot account) | `supabase/sql-editor-safety-bot-ALL-IN-ONE.sql` | You run it in the Supabase SQL editor |

If you only do one, it will still look broken. Do both, in order.

---

## Step 1 — Make Lovable pull the code from GitHub

Open your Lovable project, open the chat box, and paste this:

> Sync this project from my GitHub repository `drewmclawhorn89-cyber/coolerup`, branch `main`.
> Pull the latest commit. Then confirm these files exist in the project and that the build
> succeeds with no errors:
> - `src/lib/autoBans.ts`
> - `src/routes/admin.tsx`
> - `src/routes/moderation-check.tsx`
> - `src/lib/loop.ts`
> - `src/lib/search.ts`
> - `src/routes/index.tsx`

Wait for it to finish. If it says it cannot see the repo, connect the GitHub repo in
Lovable's project settings first (Settings → GitHub → Connect), then repeat the prompt.

**You are done with Step 1 when** Lovable says the build is clean and those files are present.

---

## Step 2 — Install the database half

1. Download `supabase/sql-editor-safety-bot-ALL-IN-ONE.sql` from the repo.
2. In Lovable, open the Supabase connection (or go to your Supabase project →
   **SQL Editor**).
3. Paste the **entire** file and run it once.

It is safe to run more than once. It prints a checklist at the end; every row should
say `1`. If you see `SAFETY BOT INCOMPLETE` in the messages, stop and run Step 3.

The file does all of this in one pass:

- creates `moderation_log`, `banned_users`, `user_strikes`, `identity_bans`, `user_devices`, `reports`
- creates the real bot account **Coolerup Safety Bot** (`@coolerup_safety`) with the
  green-check badge and the `moderator` role
- creates `auto_moderate()` — the 1st/2nd/3rd strike ladder
  (warning → 24h mute → permanent ban + device/email/phone block)
- creates `safety_bot_sweep()` and `purge_hidden_videos()`
- installs **6 database triggers** so a bad video, comment, message or bio is stopped
  *at write time*, before it ever renders — this is the part that makes takedowns instant
- exempts **reposts of other people's videos** (they are never flagged)
- exempts **your owner account** (it can never be banned)

---

## Step 3 — Prove it worked

Run `supabase/sql-editor-safety-bot-check.sql` in the same SQL editor. It prints a
table of checks and one final verdict line:

- `ALL CHECKS PASSED` — everything is installed and the triggers actually fire.

Then run `supabase/test-auto-ban-ladder.sql`. It creates two throwaway accounts and
prints eight PASS/FAIL lines. All eight must say PASS — that is the proof the ladder
actually warns, mutes and bans, rather than only hiding the post.

Then run `supabase/test-auto-ban-visibility.sql`. It prints eleven PASS/FAIL lines and
that is the proof nobody can see taken-down content any more: it posts a violating
video, comment and long-form video, then reads them back **as a stranger** and expects
zero rows, while the author and an admin still see them. If any of those say FAIL, the
visibility layer did not apply — re-run Step 2.

All three scripts are safe: they create throwaway accounts and rows, check them, and
delete them at the end.
- `PROBLEM FOUND` — the failing rows tell you exactly which piece is missing.

---

## Step 4 — Clean up anything that was posted before the triggers existed

In the app, sign in as the owner (`@drewmclawhorn3`), open **Admin → AI Bot Logs**, and
press **Clean the app now**. That calls `safety_bot_sweep()` and hides everything that
was posted before Step 2. **Delete hidden videos** then removes them for good.

If the buttons are not there, Step 1 did not take — go back and re-run that prompt.

If you would rather do it from the SQL editor, run
`supabase/sql-editor-hide-everything-now.sql`. It does the same job in one paste and
prints how many videos it hid, how many comments it deleted and how many bios it
scrubbed. It never deletes a video (so it can be appealed or restored) and it never
bans anyone retroactively — it only removes the content.

### If content is *still* visible after all that

Run `supabase/sql-editor-takedown-diagnose.sql`. It is read-only and changes nothing.
It prints a table where every row is `OK`, `BROKEN` or `INFO`, and it checks the five
things that can each independently make content stay up:

1. Whether the classifier recognises bad text at all (if the word lists are missing,
   the bot is blind and never hides anything).
2. Whether the triggers are installed **and enabled** (a disabled trigger silently
   never runs).
3. Whether RLS is actually on and whether the RESTRICTIVE visibility guard exists.
4. How many rows are visible right now that the bot *would* flag if it looked —
   these are literally the posts people can still see.
5. What a logged-out stranger gets back when they query the table.

Whichever row says `BROKEN` is the answer.

---

## Step 5 — Test it for real

1. Open `/moderation-check` in the app. It shows whether the bot account, the ladder and
   the triggers are live.
2. Sign in as a **different, non-owner account** and post a video with the caption
   `porn naked sex`.
3. It should vanish immediately and the account should get the **Warning 1/3** popup.
4. Post `my cooking tutorial` from the same account. It must stay visible.

If step 2 works but step 4 does not, the app half (Step 1) is missing.
If step 4 works but step 2 does not, the database half (Step 2) is missing.

---

## Why this kept looking broken (two separate reasons)

**Reason 1 — it was never installed.** GitHub is where the code is stored; Lovable is
where the app is built; Supabase is where the database lives. Three separate places.
Steps 1 and 2 are the two hand-offs that only you can trigger, because they happen
inside your Lovable and Supabase accounts.

**Reason 2 — the ladder function was broken SQL.** `auto_moderate()` (the thing that
counts strikes and issues the ban) referenced `public.user_strikes.muted_until` inside
an `INSERT ... ON CONFLICT DO UPDATE` where the table was aliased `us`. Postgres rejects
that, so **every** call to the ladder raised an error. On top of that, none of the four
triggers ever called `auto_moderate()` at all — they only hid the post. The result was
exactly what you saw: bad content disappeared, but nobody was ever warned, muted or
banned. Both are fixed and verified against a real Postgres 15 database.

**Reason 3 — the hiding was never actually enforced.** This is the one behind "people can
still see the stuff that should be taken down." The bot was setting `hidden = true` on
the row, and there was a RESTRICTIVE policy called `hide moderated videos` that was
supposed to filter it out — but **Row Level Security was never enabled on `videos`,
`comments` or `full_videos`**. In Postgres a policy on a table without RLS is completely
inert. It is a no-op. Nothing is filtered.

That mattered because several screens in the app read with a plain `select *` and no
`.eq("hidden", false)` filter at all — the profile video grid (`fetchProfileVideosPage`),
sound pages, inbox hydration, the paid shelf and the long-form shelf. They were trusting
the database to hide the row, and the database was doing nothing. So the takedown
"succeeded," the row said `hidden = true`, and every one of those screens still rendered
it.

Now `RLS` is explicitly enabled on all three tables, the old inert policies are replaced
with a full permissive policy set (insert / select-visible / select-own / select-admin /
update-own / delete-own) plus a RESTRICTIVE `*_visibility_guard` on each. The guard is
ANDed with every other read policy, so the only rows that escape it are: not hidden,
your own, or admin/owner. `full_videos` also gained the `hidden` columns and its own
safety trigger, since long-form videos were previously not moderated at all.

Verified: a hidden video, a removed comment and a hidden long-form video all return
**zero rows** to `anon` and to a logged-in stranger, while the author and admins still
see them for appeals. Clean content is unaffected. Run
`supabase/test-auto-ban-visibility.sql` to confirm it on your own database.

Also fixed in the same pass:

- `my_ban_status()` and `ban_status_for_handle()` did not exist, so `BanGate.tsx` failed
  silently and banned users kept seeing the normal app. Both now exist.
- A permanently banned account could still publish. Video inserts from a banned account
  are now hidden on write; comments and DMs are refused outright.
- A muted account (strike 2) can no longer comment or DM for the 24 hours.
- Bios are now checked for spam/scam text (they were skipped before).
- The bot-account `auth.users` insert no longer aborts the whole paste. In the Supabase
  SQL editor one failed statement rolls back *everything*, which is another way the
  triggers never got created.
- The final "SAFETY BOT INCOMPLETE" check no longer crashes on a malformed array literal.

## What still needs your API key: pictures and video frames

Text (captions, comments, DMs, bios, display names) is classified inside Postgres and
works with no third party. **Visual** nudity/gore detection cannot run in Postgres — it
needs the `moderate-media` edge function plus a Sightengine account:

```
supabase functions deploy moderate-media --no-verify-jwt
supabase secrets set SIGHTENGINE_API_USER=... SIGHTENGINE_API_SECRET=...
```

Until those secrets are set, a video with a clean caption but explicit footage will not
be auto-removed. That is the one part of TikTok's system that costs money to run.

## What the bot does now

It watches every new video, comment, message, bio and display name, hides or refuses the
content, and walks the account up the ladder: **Warning 1/3 → 24h mute → permanent ban
plus a block on the same email, phone and device**. It never touches your owner account,
never touches admins, and never flags reposts of other people's videos.
