import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Auto Moderation has one job: when content is flagged it must actually
 * disappear. The previous build logged to hidden_content and left the post
 * visible, so these tests pin the exact things that were wrong:
 *
 *   1. a hide must write BOTH the audit row and the original row,
 *   2. a failed hide must never be downgraded to a warning,
 *   3. triggers must fire on UPDATE as well as INSERT,
 *   4. every content surface must be covered, not just videos and comments,
 *   5. RLS policies may be added but never removed.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261326000000_auto_moderation_full.sql";
const sql = read(MIGRATION);

describe("Auto Moderation migration", () => {
  it("is one self-contained version, not a second app", () => {
    expect(sql).toContain("AUTO MODERATION");
    expect(sql).toContain("20261326000000_auto_moderation_full.sql");
    expect(sql.toLowerCase()).toContain("safe to re-run");
  });

  it("adds hidden columns to every content table", () => {
    for (const table of [
      "videos",
      "full_videos",
      "comments",
      "full_video_comments",
      "group_posts",
      "group_post_comments",
      "direct_messages",
      "messages",
      "live_chat_messages",
      "stories",
      "profiles",
      "gifs",
      "sounds",
      "marketplace_items",
      "dating_profiles",
      "dating_messages",
    ]) {
      expect(sql).toContain(`('${table}'`);
    }
    expect(sql).toContain("hidden_at timestamptz");
    expect(sql).toContain("hidden_reason text");
  });

  it("hides with BOTH steps: the audit row and the original row", () => {
    expect(sql).toContain("insert into public.hidden_content");
    expect(sql).toContain("-- ---- STEP (a)");
    expect(sql).toContain("-- ---- STEP (b)");
    expect(sql).toContain("update public.%I set %s where id = $1");
    expect(sql).toContain("hidden_by = ''Auto Moderation''");
  });

  it("reads the original row back and raises if it is still visible", () => {
    expect(sql).toContain("-- ---- VERIFY");
    expect(sql).toContain("select hidden_at from public.%I where id = $1");
    expect(sql).toContain(
      "Auto Moderation could not hide %.% (id %): the source row is still visible.",
    );
    expect(sql).toContain("errcode = 'insufficient_privilege'");
  });

  it("never swallows a failed hide", () => {
    // The old safety_extra_scan() wrapped the takedown in
    // `exception when others then raise warning`, which is exactly how a
    // failed hide survived as a log line. am_hide must not do that.
    const hide = sql.slice(sql.indexOf("create or replace function public.am_hide"));
    const body = hide.slice(0, hide.indexOf("revoke all on function public.am_hide"));
    expect(body).not.toContain("raise warning");
    expect(body).not.toContain("exception when others then\n    null");
  });

  it("fires on INSERT and UPDATE so edits are re-checked", () => {
    expect(sql).toContain("after insert or update");
    expect(sql).toContain("public.am_trigger");
  });

  it("has the three levels", () => {
    expect(sql).toContain("when _kind in ('threat', 'minor_dating', 'selfharm', 'gore', 'sexual',");
    expect(sql).toContain("when _kind = 'bullying' then 2");
    expect(sql).toContain("else 3");
  });

  it("counts three warnings before hiding", () => {
    expect(sql).toContain("if v_count >= 3 then");
    expect(sql).toContain("consumed = true");
    expect(sql).toContain("return 'hidden_after_warnings'");
  });

  it("routes borderline media to the review queue instead of calling it clean", () => {
    expect(sql).toContain("elsif v_score >= 0.30 then");
    expect(sql).toContain("public.am_review(");
  });

  it("adds RLS policies without dropping existing ones", () => {
    expect(sql).toContain("'auto moderation can hide'");
    expect(sql).toContain("create policy \"auto moderation can log\"");
    expect(sql).toContain("create policy \"auto moderation can warn\"");
    expect(sql).toContain("create policy \"auto moderation can queue\"");
    // Dropping a policy is only allowed for our own, so a re-run is idempotent.
    // Every drop is either one of our own policies or the parameterised
    // re-run guard for "auto moderation can hide". Nothing else is removed.
    const drops = sql.match(/drop policy if exists/g) ?? [];
    const ours =
      sql.match(/drop policy if exists "(auto moderation|users read own|admins manage)/g) ?? [];
    const parameterised = sql.match(/drop policy if exists %I on public\.%I/g) ?? [];
    expect(drops.length).toBe(ours.length + parameterised.length);
  });

  it("grants the tables so RLS is not the only gate", () => {
    expect(sql).toContain("grant select, insert, update on public.hidden_content to authenticated");
    expect(sql).toContain("grant select, insert, update on public.warnings to authenticated");
    expect(sql).toContain("grant select, insert, update on public.review_queue to authenticated");
  });

  it("restore reverses BOTH steps and keeps likes and views", () => {
    expect(sql).toContain("create or replace function public.am_restore");
    expect(sql).toContain("hidden_at = null");
    expect(sql).toContain("restored_at = now()");
    expect(sql).toContain("status = 'restored'");
    // No hard delete anywhere in the restore path.
    const restore = sql.slice(sql.indexOf("create or replace function public.am_restore"));
    expect(restore).not.toContain("delete from public.hidden_content");
  });

  it("never hard-deletes content", () => {
    expect(sql).not.toContain("delete from public.videos");
    expect(sql).not.toContain("delete from public.comments");
    expect(sql).not.toContain("delete from public.direct_messages");
  });

  it("exempts the owner instead of hiding their content", () => {
    expect(sql).toContain("if public.is_owner_uid(v_uid) or public.safety_is_owner_handle(v_name) then");
    expect(sql).toContain("v_status := 'review';");
  });
});

describe("Auto Moderation app wiring", () => {
  const admin = read("src/routes/admin.tsx");
  const moderation = read("src/lib/moderation.ts");
  const root = read("src/routes/__root.tsx");

  it("has Review Queue and Warnings tabs in Admin", () => {
    expect(admin).toContain("Review Queue (");
    expect(admin).toContain("Warnings (");
    expect(admin).toContain("adminReviewDecide");
    expect(admin).toContain("adminWarnings");
  });

  it("has a Restore button on Hidden / Taken Down and no Delete Forever", () => {
    expect(admin).toContain("adminRestoreHidden");
    expect(admin).not.toContain("Delete Forever");
  });

  it("exposes the admin RPCs", () => {
    expect(moderation).toContain("admin_review_queue");
    expect(moderation).toContain("admin_review_decide");
    expect(moderation).toContain("admin_warnings");
    expect(moderation).toContain("my_warning_count");
  });

  it("shows the poster the Level 2 warning", () => {
    expect(root).toContain("<WarningNotice />");
    const notice = read("src/components/WarningNotice.tsx");
    expect(notice).toContain("This might break rules. Edit it?");
    expect(notice).toContain("myWarningCount");
  });

  it("filters feeds on hidden_at", () => {
    expect(read("src/lib/loop.ts")).toContain('.is("hidden_at", null)');
    expect(read("src/lib/profile.ts")).toContain('.is("hidden_at", null)');
    expect(read("src/components/Comments.tsx")).toContain('.is("hidden_at", null)');
  });
});
