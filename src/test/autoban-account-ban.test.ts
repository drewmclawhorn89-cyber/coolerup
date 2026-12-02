import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261325000000_autoban_account_ban_at_3.sql"),
  "utf8",
);

describe("Auto Ban: account ban at 3 violations", () => {
  it("puts the threshold in exactly one place", () => {
    expect(sql).toContain("create or replace function public.safety_ban_threshold()");
    expect(sql).toMatch(/select 3\s*\n\$\$/);
  });

  it("counts distinct hidden videos as strikes", () => {
    expect(sql).toContain("create or replace function public.safety_account_strikes(_uid uuid)");
    expect(sql).toContain("count(distinct v.id)");
  });

  it("does not count the ban's own takedowns as strikes", () => {
    expect(sql).toContain("coalesce(v.hidden_reason, '') <> 'Author banned'");
  });

  it("bans through banned_users, not by mass-hiding", () => {
    expect(sql).toContain("insert into public.banned_users");
    expect(sql).toContain("is_permanent");
    expect(sql).toContain("auto");
  });

  it("is idempotent on an existing ban", () => {
    expect(sql).toContain("on conflict (username) do update");
  });

  it("never auto-bans the owner or an admin", () => {
    expect(sql).toContain("public.is_owner_uid(_uid) or public.is_admin_uid(_uid)");
    expect(sql).toContain("return 'protected'");
  });

  it("always supplies a non-null unique username", () => {
    expect(sql).toContain("coalesce(v_handle, 'user-' || _uid::text)");
  });

  it("guards against recursion", () => {
    expect(sql).toContain("coolerup.account_ban");
    expect(sql).toMatch(/current_setting\('coolerup\.account_ban', true\)/);
  });

  it("fires when a video becomes hidden", () => {
    expect(sql).toContain("create trigger videos_account_ban_check");
    expect(sql).toContain("after update on public.videos");
    expect(sql).toContain("new.hidden_at is null or old.hidden_at is not null");
  });

  it("bans retroactively for accounts already over the line", () => {
    expect(sql).toContain("create or replace function public.safety_account_ban_sweep()");
    expect(sql).toContain("having count(distinct v.id) >= v_threshold");
  });

  it("keeps the profile flag in sync", () => {
    expect(sql).toContain("set is_banned = true");
    expect(sql).toContain("ban_reason = v_reason");
  });

  it("locks the ban functions down to service_role", () => {
    expect(sql).toContain(
      "revoke all on function public.safety_ban_account(uuid, text, text) from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "grant execute on function public.safety_ban_account(uuid, text, text) to service_role;",
    );
  });

  it("does not re-introduce the removed cascade", () => {
    expect(sql).not.toContain("safety_repeat_offender");
    expect(sql).not.toMatch(/for v_row in\s*\n\s*select \* from public\.videos/);
  });
});
