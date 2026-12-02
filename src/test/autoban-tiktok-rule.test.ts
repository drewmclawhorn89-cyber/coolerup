import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * TikTok hides on detection, not on the third report. Without a pixel provider
 * the closest honest equivalent is: act on the FIRST credible report, where
 * "credible" is defined so one person cannot take down a rival's video.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261323000000_autoban_tiktok_aggressive.sql";
const ADMIN = "src/routes/admin.tsx";

describe("one credible report hides a video", () => {
  const sql = read(MIGRATION);

  it("defines the trust check", () => {
    expect(sql).toContain("create or replace function public.safety_reporter_trusted");
  });

  it("requires the reporter account to be at least 24 hours old", () => {
    expect(sql).toContain("p.created_at <= now() - interval '24 hours'");
  });

  it("rejects mass reporters", () => {
    expect(sql).toContain("count(*) < 10");
    expect(sql).toContain("r.created_at >= now() - interval '24 hours'");
  });

  it("rejects a reporter reporting their own video", () => {
    expect(sql).toContain("_reporter_id <> _video_owner");
  });

  it("fails closed when the profile row is missing", () => {
    expect(sql).toMatch(/where p\.id = _reporter_id[\s\S]{0,80}limit 1\),\s*false/);
  });

  it("hides on a single trusted report", () => {
    expect(sql).toContain("coalesce(v_trusted, 0) < 1 and coalesce(v_all, 0) < 3");
  });

  it("keeps the three-report path for untrusted pile-ons", () => {
    expect(sql).toContain("coalesce(v_all, 0) < 3");
  });

  it("replaces the report trigger with the new rule", () => {
    expect(sql).toContain("create or replace function public.reports_autohide()");
    expect(sql).toContain("drop trigger if exists reports_autohide on public.reports;");
    expect(sql).toContain("execute function public.reports_autohide();");
  });

  it("uses the same rule in the queue resolver", () => {
    expect(sql).toContain("create or replace function public.safety_media_resolve_pending");
    expect(sql).toContain("if coalesce(v_trusted, 0) >= 1 or coalesce(v_all, 0) >= 3 then");
  });

  it("re-judges a reported video's queue rows immediately", () => {
    expect(sql).toContain("create or replace function public.safety_report_resolve_queue()");
    expect(sql).toContain("create trigger reports_resolve_queue");
    expect(sql).toMatch(/and status in \('pending', 'skipped', 'error'\)/);
  });

  it("requeues and re-judges the existing backlog", () => {
    expect(sql).toContain("v_result := public.safety_media_resolve_pending(5000)");
    expect(sql).toMatch(/where status in \('skipped', 'error'\)/);
  });

  it("never blocks the migration on a backfill failure", () => {
    expect(sql).toContain("raise warning 'tiktok rule backfill failed");
  });

  it("keeps the resolver service-role only", () => {
    expect(sql).toContain(
      "revoke all on function public.safety_media_resolve_pending(integer) from public, anon, authenticated;",
    );
  });
});

describe("admin panel reflects the one-report rule", () => {
  const admin = read(ADMIN);

  it("says a single credible report hides a video", () => {
    expect(admin).toContain("A single credible report now hides a video");
  });

  it("describes the guardrails", () => {
    expect(admin).toContain("at least 24h old, not the owner, not a mass-reporter");
  });

  it("no longer claims a 2+ report threshold", () => {
    expect(admin).not.toContain("2+ serious reports hides it");
  });
});
