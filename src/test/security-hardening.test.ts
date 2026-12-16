import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const migration = read("supabase/migrations/20261204000000_security_hardening.sql");
const youtube = read("src/lib/youtube.functions.ts");
const groups = read("src/lib/groups.ts");
const notify = read("src/lib/notify.ts");
const push = read("src/lib/push.functions.ts");
const coinsFn = read("src/lib/coins.functions.ts");

describe("security hardening migration", () => {
  it("only lets admins update coin balances", () => {
    expect(migration).toContain('create policy "admins update coin balances"');
    expect(migration).toContain("using (public.is_admin())");
    expect(migration).toContain(
      "revoke insert, delete on public.user_coins from anon, authenticated",
    );
  });

  it("guards the manual credit RPC behind an admin check", () => {
    expect(migration).toContain("create or replace function public.admin_credit_coins");
    expect(migration).toContain("if not public.is_admin() then");
    expect(migration).toContain("raise exception 'not_admin'");
  });

  it("blocks group members from promoting themselves", () => {
    // The old policy allowed `auth.uid() = user_id` on update; the new one must
    // require group admin for every membership change.
    expect(migration).toContain('create policy "admins update members" on public.group_members');
    expect(migration).toContain("using (public.is_group_admin(group_id))");
    expect(migration).toContain("create trigger group_member_role_guard");
    expect(migration).toContain("only a group admin can change member roles");
  });

  it("scopes full_videos writes to the row owner", () => {
    expect(migration).toContain(
      'create policy "owner updates youtube videos" on public.full_videos',
    );
    expect(migration).toContain(
      'create policy "owner inserts youtube videos" on public.full_videos',
    );
    expect(migration).toContain("auth.uid() = user_id");
  });

  it("keeps sounds public-read and owner-write", () => {
    expect(migration).toContain('create policy "public read sounds" on public.sounds');
    expect(migration).toContain('create policy "owner insert sounds" on public.sounds');
    expect(migration).toContain('create policy "owner update sounds" on public.sounds');
    expect(migration).toContain('create policy "owner delete sounds" on public.sounds');
  });

  it("restricts notification inserts to friends/followers or admins", () => {
    expect(migration).toContain("create or replace function public.can_notify");
    expect(migration).toContain('create policy "notifs insert as actor" on public.notifications');
    expect(migration).toContain("public.can_notify(target_user_id)");
  });

  it("sweeps every table for RLS and drops allow-all policies", () => {
    expect(migration).toContain("c.relrowsecurity = false");
    expect(migration).toContain("and cmd = 'ALL'");
    expect(migration).toContain("coalesce(qual, 'true') = 'true'");
    expect(migration).toContain("notify pgrst, 'reload schema'");
  });
});

describe("YouTube server functions", () => {
  it("requires auth on both duration writers", () => {
    const refresh = youtube.slice(youtube.indexOf("refreshYouTubeDurations"));
    const save = youtube.slice(youtube.indexOf("saveYouTubeDurations"));
    expect(refresh.slice(0, 400)).toContain(".middleware([requireSupabaseAuth])");
    expect(save.slice(0, 400)).toContain(".middleware([requireSupabaseAuth])");
  });

  it("scopes every duration write to the caller's user id", () => {
    expect(youtube).toContain("const userId = context.userId;");
    expect(youtube).toContain('.eq("user_id", userId)');
    // No write may be keyed only by youtube_id.
    const writes = youtube.match(/\.update\(\{ duration: seconds \}\)[\s\S]*?;/g) ?? [];
    expect(writes.length).toBeGreaterThanOrEqual(2);
    for (const write of writes) {
      expect(write).toContain('.eq("user_id", userId)');
    }
  });

  it("inserts new videos with the token user id, not a body field", () => {
    expect(youtube).toContain("user_id: userId");
    expect(youtube).not.toContain("user_id: data.userId");
  });
});

describe("group role management", () => {
  it("verifies the caller is a group admin before changing roles", () => {
    expect(groups).toContain("async function assertGroupAdmin");
    expect(groups).toContain("Only a group admin can manage members.");
    const setRole = groups.slice(groups.indexOf("export async function setMemberRole"));
    expect(setRole.slice(0, 500)).toContain("await assertGroupAdmin(groupId)");
    expect(setRole).toContain("You can't change your own role.");
  });

  it("guards approve and remove as well", () => {
    const approve = groups.slice(groups.indexOf("export async function approveMember"));
    expect(approve.slice(0, 300)).toContain("await assertGroupAdmin(groupId)");
    const remove = groups.slice(groups.indexOf("export async function removeMember"));
    expect(remove.slice(0, 300)).toContain("await assertGroupAdmin(groupId)");
  });
});

describe("notification authorization", () => {
  it("allows any signed-in actor to notify any recipient without follow restrictions", () => {
    expect(notify).toContain("async function canNotify");
    expect(notify).toContain("Boolean(targetUserId && actorUserId)");
    expect(notify).not.toContain("no follow relationship with the recipient");
  });

  it("verifies a real saved notification row server-side without follow or device limits", () => {
    expect(push).toContain("async function canNotify");
    expect(push).toContain("Boolean(actorId && targetId)");
    expect(push).toContain('.from("notifications")');
    expect(push).not.toContain("You can only notify people you follow.");
    expect(push).not.toContain("This device is registered to another account");
  });
});

describe("coin credit", () => {
  it("exposes a server-only admin credit function", () => {
    expect(coinsFn).toContain("export const adminCreditCoins");
    expect(coinsFn).toContain(".middleware([requireSupabaseAuth])");
    expect(coinsFn).toContain('if (!profile?.is_admin) throw new Error("Admins only.")');
    expect(coinsFn).toContain('rpc("admin_credit_coins"');
  });
});

describe("migration schema prerequisites", () => {
  // Regression guard for the bug that made the first security pass a no-op:
  // the script referenced `profiles.is_admin` and `sounds.user_id` but never
  // created them, so Postgres aborted the whole transaction on statement one.
  const firstUse = (needle: string) => migration.indexOf(needle);
  const firstCreate = (needle: string) => migration.indexOf(needle);

  it("creates profiles.is_admin before any function reads it", () => {
    const addColumn = firstCreate("add column if not exists is_admin boolean");
    const readColumn = firstUse("coalesce(p.is_admin, false)");
    expect(addColumn).toBeGreaterThan(-1);
    expect(readColumn).toBeGreaterThan(-1);
    expect(addColumn).toBeLessThan(readColumn);
  });

  it("creates sounds.user_id before the owner policies use it", () => {
    const addColumn = firstCreate("add column if not exists user_id uuid");
    const policy = firstUse('create policy "owner insert sounds"');
    expect(addColumn).toBeGreaterThan(-1);
    expect(policy).toBeGreaterThan(-1);
    expect(addColumn).toBeLessThan(policy);
  });

  it("backfills ownership from the source video and the creator handle", () => {
    expect(migration).toContain("update public.sounds s");
    expect(migration).toContain("from public.videos v");
    expect(migration).toContain(
      "where lower(coalesce(p.handle, '')) = lower(coalesce(s.creator_username, ''))",
    );
  });

  it("keeps the helper functions creatable even if optional tables are missing", () => {
    // plpgsql + to_regclass guards instead of a sql function that resolves
    // columns at CREATE time.
    expect(migration).toContain("language plpgsql\nstable\nsecurity definer");
    expect(migration).toContain("to_regclass('public.user_roles') is not null");
  });

  it("does not write audit rows to columns moderation_log lacks", () => {
    expect(migration).toContain("insert into public.moderation_log (action)");
    expect(migration).not.toContain("insert into public.moderation_log (actor_id");
  });
});

describe("security advisor hardening migration", () => {
  const advisor = read("supabase/migrations/20261205000000_security_advisor_hardening.sql");

  it("pins search_path on every public function", () => {
    expect(advisor).toContain("alter function %s set search_path = public, extensions, pg_temp");
    expect(advisor).toContain("cfg like 'search_path=%'");
  });

  it("makes banned_words admin-only", () => {
    expect(advisor).toContain('create policy "admins read banned words"');
    expect(advisor).toContain("revoke all on public.banned_words from anon");
  });

  it("keeps muted_words readable but admin-writable", () => {
    expect(advisor).toContain('create policy "muted words are public"');
    expect(advisor).toContain('create policy "admins manage muted words"');
    expect(advisor).toContain(
      "revoke insert, update, delete on public.muted_words from anon, authenticated",
    );
  });

  it("removes EXECUTE from trigger functions", () => {
    expect(advisor).toContain("p.prorettype = 'trigger'::regtype");
    expect(advisor).toContain("revoke all on function %s from anon, authenticated");
  });

  it("guards every optional table with to_regclass", () => {
    expect(advisor).toContain("to_regclass('public.banned_words') is not null");
    expect(advisor).toContain("to_regclass('public.muted_words') is not null");
  });
});

describe("full security remediation migration", () => {
  const remediation = read("supabase/migrations/20261206000000_full_security_remediation.sql");

  it("blocks users from promoting themselves to admin", () => {
    expect(remediation).toContain("revoke update (is_admin) on public.profiles");
    expect(remediation).toContain("create trigger profiles_admin_flag_guard");
    expect(remediation).toContain("only an admin can change is_admin");
    // Service-role writes (auth.uid() is null) must still pass.
    expect(remediation).toContain("if auth.uid() is not null and not public.is_admin() then");
  });

  it("keeps birthday and venmo_handle out of the public profile surface", () => {
    expect(remediation).toContain("revoke select on public.profiles from anon, authenticated");
    expect(remediation).toContain("grant select (%s) on public.profiles to anon, authenticated");
    // The grant list must not include the private columns.
    const grantBlock = remediation.slice(
      remediation.indexOf("and column_name in ("),
      remediation.indexOf("if public_cols is null"),
    );
    expect(grantBlock).not.toContain("birthday");
    expect(grantBlock).not.toContain("venmo_handle");
  });

  it("exposes the owner's private fields only through my_profile()", () => {
    expect(remediation).toContain("create or replace function public.my_profile()");
    expect(remediation).toContain("where id = auth.uid()");
    expect(remediation).toContain("revoke all on function public.my_profile() from public, anon");
    expect(remediation).toContain("grant execute on function public.my_profile() to authenticated");
  });

  it("scopes content writes to the row owner", () => {
    expect(remediation).toContain("with check (auth.uid() = user_id)");
    expect(remediation).toContain("using (auth.uid() = user_id)");
    expect(remediation).toContain("'videos', 'comments', 'likes', 'follows', 'gifs'");
  });

  it("never grants write access to server-owned tables", () => {
    const list = remediation.slice(
      remediation.indexOf("content text[] := array["),
      remediation.indexOf("];", remediation.indexOf("content text[] := array[")),
    );
    for (const serverOwned of [
      "user_coins",
      "user_balance",
      "payouts",
      "live_gifts",
      "video_views",
      "moderation_log",
    ]) {
      expect(list).not.toContain(serverOwned);
    }
  });
});

describe("giphy key is not shipped to the browser", () => {
  const giphy = read("src/lib/giphy.functions.ts");
  const picker = read("src/components/GifPicker.tsx");

  it("proxies Giphy on the server instead of returning the key", () => {
    expect(giphy).not.toContain("return { key:");
    expect(giphy).toContain("export const searchGiphy");
    expect(giphy).toContain("api_key: key");
  });

  it("no longer reads VITE_GIPHY_API_KEY in the client bundle", () => {
    expect(picker).not.toContain("VITE_GIPHY_API_KEY");
    expect(picker).not.toContain("getGiphyKey");
    expect(picker).toContain("searchGiphy");
  });

  it("reads the key only from the server-side GIPHY_API_KEY secret", () => {
    expect(giphy).toContain('process.env["GIPHY_API_KEY"]');
    // The file may *mention* VITE_GIPHY_API_KEY in a comment explaining why it
    // is unsafe, but it must never read it.
    expect(giphy).not.toMatch(/process\.env\[["']VITE_GIPHY_API_KEY["']\]/);
    expect(giphy).not.toMatch(/import\.meta\.env/);
  });

  it("never hardcodes a key literal", () => {
    // A real Giphy key is a long alphanumeric run. If one is ever pasted into
    // the source, this fails before it can reach a commit.
    expect(giphy).not.toMatch(/["'][A-Za-z0-9]{25,}["']/);
  });
});

describe("secrets cannot be committed", () => {
  const gitignore = read(".gitignore");
  const envExample = read(".env.example");

  it("gitignores .env while keeping the template", () => {
    expect(gitignore).toMatch(/^\.env$/m);
    expect(gitignore).toContain("!.env.example");
  });

  it("does not advertise the VITE_ Giphy variant", () => {
    // Vite inlines VITE_* into the browser bundle, so this name is a trap: it
    // looks like config but publishes the key to every visitor.
    expect(envExample).not.toContain("VITE_GIPHY_API_KEY");
    expect(envExample).toContain("GIPHY_API_KEY=");
  });

  it("ships the template with blank values only", () => {
    const assigned = envExample
      .split("\n")
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .filter((line) => line.split("=").slice(1).join("=").trim() !== "");
    expect(assigned).toEqual([]);
  });
});

describe("remaining findings follow-up migration", () => {
  const sql = read("supabase/migrations/20261207000000_close_remaining_findings.sql");

  it("takes muted_words away from anon but keeps it for signed-in readers", () => {
    expect(sql).toContain("revoke select on public.muted_words from anon");
    expect(sql).toContain("grant select on public.muted_words to authenticated");
  });

  it("stops anonymous reads of live_gifts", () => {
    expect(sql).toContain("revoke select on public.live_gifts from anon");
  });

  it("revokes anon SELECT on every table outside the public allowlist", () => {
    expect(sql).toContain("public_tables text[] := array[");
    expect(sql).toContain("revoke select on public.%I from anon");
    // private tables must not appear in the allowlist
    for (const privateTable of [
      "user_coins",
      "user_balance",
      "payouts",
      "coin_purchases",
      "gift_card_orders",
      "direct_messages",
      "moderation_log",
      "muted_words",
      "live_gifts",
      "reports",
    ]) {
      expect(sql).not.toMatch(new RegExp(`'${privateTable}',`));
    }
  });

  it("revokes anonymous EXECUTE on public functions", () => {
    expect(sql).toContain("revoke execute on function %s from anon");
  });

  it("moves extensions out of the public schema", () => {
    expect(sql).toContain("alter extension %I set schema extensions");
  });
});

describe("payments fail closed when no gateway is configured", () => {
  const payments = read("src/lib/payments.functions.ts");

  it("never reports a charge as recorded without a real gateway", () => {
    expect(payments).not.toContain('status: "recorded"');
    expect(payments).not.toContain("configured: false, card: EMPTY_CARD");
  });

  it("requires a signed-in user for the status probe", () => {
    expect(payments).toMatch(
      /paymentStatus = createServerFn\(\{ method: "GET" \}\)\s*\n\s*\.middleware\(\[requireSupabaseAuth\]\)/,
    );
  });
});

describe("unauthenticated server functions require auth", () => {
  it("gates the coin payment status (it exposes the Stripe publishable key)", () => {
    const coins = read("src/lib/coins.functions.ts");
    expect(coins).toMatch(
      /coinPaymentStatus = createServerFn\(\{ method: "GET" \}\)\s*\n\s*\.middleware\(\[requireSupabaseAuth\]\)/,
    );
  });

  it("gates the gift card status probe", () => {
    const gift = read("src/lib/giftcards.functions.ts");
    expect(gift).toMatch(
      /giftCardStatus = createServerFn\(\{ method: "GET" \}\)\s*\n\s*\.middleware\(\[requireSupabaseAuth\]\)/,
    );
  });

  it("gates the Giphy proxy so it cannot be used as an open relay", () => {
    const giphy = read("src/lib/giphy.functions.ts");
    expect(giphy).toMatch(
      /searchGiphy = createServerFn\(\{ method: "GET" \}\)\s*\n\s*\.middleware\(\[requireSupabaseAuth\]\)/,
    );
  });
});
