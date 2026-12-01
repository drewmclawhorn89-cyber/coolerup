import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Auto Ban is soft-delete only. These tests pin the contract so a future
 * migration can't quietly reintroduce a hard delete or a "Delete Forever".
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261308000000_soft_delete_auto_ban.sql";

describe("soft-delete auto ban migration", () => {
  const sql = read(MIGRATION);

  it("adds hidden_at / hidden_reason / banned_by to content tables", () => {
    expect(sql).toContain("add column if not exists hidden_at");
    expect(sql).toContain("add column if not exists hidden_reason");
    expect(sql).toContain("add column if not exists banned_by");
    expect(sql).toContain("add column if not exists hidden_by");
  });

  it("stamps Auto Ban as the actor", () => {
    expect(sql).toContain("'Auto Ban: ' ||");
    expect(sql).toContain("'Auto Ban'");
  });

  it("neutralises the purge so nothing is hard-deleted", () => {
    expect(sql).toContain("soft-delete only");
  });

  it("has an allow-list so restored content is not re-banned", () => {
    expect(sql).toContain("create table if not exists public.moderation_allowlist");
    expect(sql).toContain("safety_is_allowlisted");
  });

  it("exposes the admin restore RPCs", () => {
    for (const fn of [
      "admin_hidden_content",
      "admin_restore_hidden",
      "admin_keep_hidden",
      "admin_restore_all_auto_banned",
      "admin_hide_content",
    ]) {
      expect(sql).toContain(`function public.${fn}`);
    }
  });

  it("notifies the user when their content is restored", () => {
    expect(sql).toContain("Your video was restored");
  });

  it("never bans the owner account", () => {
    expect(sql).toContain("is_owner_uid");
    expect(sql).toContain("target_is_owner");
  });

  it("does not contain any delete-from-content statement", () => {
    expect(sql).not.toMatch(/delete\s+from\s+public\.(videos|comments|direct_messages)/i);
  });

  it("never blocks a comment insert with row-level security", () => {
    // The old RESTRICTIVE select policy made INSERT ... RETURNING fail.
    expect(sql).toContain('drop policy if exists "hide moderated comments"');
    expect(sql).toContain('drop policy if exists "hide moderated videos"');
    expect(sql).toContain('create policy "comments_insert_anyone"');
    expect(sql).toContain("as permissive for insert to anon, authenticated");
    expect(sql).toContain("with check (true)");
    // No policy may gate an insert on the row not being hidden.
    expect(sql).not.toMatch(/with check\s*\(\s*not\s+coalesce\(hidden/i);
    expect(sql).not.toMatch(/with check\s*\(\s*hidden\s*=\s*false/i);
  });

  it("shows only non-hidden comments in the feed", () => {
    expect(sql).toContain('create policy "comments_select_visible"');
    expect(sql).toContain('create policy "videos_select_visible"');
    expect(sql).toContain("using (hidden_at is null and coalesce(hidden, false) = false)");
  });

  it("lets admin and owner read hidden comments for the restore page", () => {
    expect(sql).toContain('create policy "comments_select_admin"');
    expect(sql).toContain('create policy "videos_select_admin"');
    expect(sql).toContain("public.is_admin_uid(auth.uid()) or public.is_owner_uid(auth.uid())");
  });

  it("lets the author read their own row so RETURNING succeeds", () => {
    expect(sql).toContain('create policy "comments_select_own"');
    expect(sql).toContain("using (user_id = auth.uid())");
  });

  it("mirrors every takedown into hidden_content", () => {
    expect(sql).toContain("create table if not exists public.hidden_content");
    expect(sql).toContain("function public.safety_mirror_hidden");
    expect(sql).toContain("perform public.safety_mirror_hidden(");
  });
});
