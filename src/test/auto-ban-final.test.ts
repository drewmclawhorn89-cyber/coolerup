import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Auto Ban has one job: when content is flagged it must actually disappear.
 * These tests pin the two failure modes from the previous version:
 *   1. it logged to hidden_content but swallowed the UPDATE error, and
 *   2. the feed only filtered on `hidden`, never on `hidden_at`.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261319000000_auto_ban_final.sql";

describe("Auto Ban final migration", () => {
  const sql = read(MIGRATION);

  it("is one self-contained version that supersedes the old scripts", () => {
    expect(sql).toContain("THE ONLY VERSION (FINAL)");
    expect(sql).toContain("20261319000000_auto_ban_final.sql");
  });

  it("does BOTH steps: hidden_content insert and original row update", () => {
    expect(sql).toContain("insert into public.hidden_content");
    expect(sql).toMatch(
      /update public\.%I[\s\S]{0,220}set hidden = true,[\s\S]{0,160}hidden_at = coalesce\(hidden_at, now\(\)\)/,
    );
  });

  it("raises instead of swallowing a failed hide (the logged-but-visible bug)", () => {
    expect(sql).toContain("Auto Ban could not hide");
    expect(sql).toContain("errcode = 'insufficient_privilege'");
    // The corrected function must not return 'failed' after a warning.
    expect(sql).not.toMatch(/raise warning 'Auto Ban: could not hide/);
  });

  it("guarantees step (b) with a mirror trigger on hidden_content", () => {
    expect(sql).toContain("create or replace function public.hidden_content_mirror()");
    expect(sql).toContain("create trigger hidden_content_mirror_insert");
    expect(sql).toContain("create trigger hidden_content_mirror_update");
    expect(sql).toMatch(/hidden_content_mirror_insert[\s\S]{0,120}after insert/);
  });

  it("removes the broken restrictive policies that caused the RLS error", () => {
    expect(sql).toContain('drop policy if exists "hide moderated comments"');
    expect(sql).toContain('drop policy if exists "hide moderated videos"');
    expect(sql).toContain('drop policy if exists "hide moderated dms"');
  });

  it("adds the additive Auto Ban policies", () => {
    expect(sql).toContain('create policy "Auto Ban can insert hidden"');
    expect(sql).toContain('create policy "Auto Ban can update hidden" on public.videos');
    expect(sql).toContain('create policy "Auto Ban can update hidden" on public.comments');
  });

  it("filters every feed surface on hidden_at", () => {
    expect(sql).toMatch(/hidden_at is null and coalesce\(hidden, false\) = false/);
    expect(sql).toContain("'videos','full_videos','comments','full_video_comments'");
    expect(sql).toContain("'direct_messages','messages','profiles','live_chat_messages'");
  });

  it("restores both halves", () => {
    expect(sql).toMatch(/set restored_at = now\(\),[\s\S]{0,120}restored_by = v_by/);
    expect(sql).toMatch(/set hidden = false,[\s\S]{0,120}hidden_at = null/);
  });
});

describe("client filters hidden_at", () => {
  it("feed id query only selects visible rows", () => {
    const loop = read("src/lib/loop.ts");
    expect(loop).toContain('.is("hidden_at", null)');
    expect(loop).toContain("hidden_at?: string | null");
  });

  it("comments only show visible rows", () => {
    const comments = read("src/components/Comments.tsx");
    expect(comments.match(/\.is\("hidden_at", null\)/g)?.length).toBe(2);
  });

  it("profile grid only shows visible rows", () => {
    const profile = read("src/lib/profile.ts");
    expect(profile).toContain('.eq("hidden", false).is("hidden_at", null)');
  });

  it("DMs drop hidden rows", () => {
    const dm = read("src/lib/dmMedia.ts");
    expect(dm).toContain("!r.hidden_at");
  });

  it("the feed cache never serves a hidden_at row", () => {
    const cache = read("src/lib/feed-cache.ts");
    expect(cache).toContain("!row.hidden_at");
  });
});

describe("Admin > Hidden / Taken Down", () => {
  it("has one list for every content type and a restore button", () => {
    const admin = read("src/routes/admin.tsx");
    expect(admin).toContain("adminHiddenContent");
    expect(admin).toContain("adminRestoreHidden");
    expect(admin).toContain('tab === "hidden"');
    expect(admin).toContain("Restore");
    expect(admin).not.toContain("Delete Forever");
  });
});
