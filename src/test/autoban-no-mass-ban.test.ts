import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = "supabase/migrations/20261324000000_autoban_no_mass_ban.sql";
const sql = readFileSync(resolve(process.cwd(), migrationPath), "utf8");

describe("Auto Ban: no account-wide cascade", () => {
  it("drops the repeat-offender trigger", () => {
    expect(sql).toContain("drop trigger if exists videos_repeat_offender on public.videos;");
  });

  it("drops the repeat-offender function", () => {
    expect(sql).toContain("drop function if exists public.safety_repeat_offender();");
  });

  it("never re-creates the cascade function", () => {
    expect(sql).not.toMatch(
      /create\s+(or\s+replace\s+)?function\s+public\.safety_repeat_offender/i,
    );
  });

  it("never re-creates the cascade trigger", () => {
    expect(sql).not.toMatch(/create\s+trigger\s+videos_repeat_offender/i);
  });

  it("restores videos hidden by the cascade through the audit table", () => {
    expect(sql).toContain("update public.hidden_content hc");
    expect(sql).toContain("set restored_at = now()");
    expect(sql).toContain("like 'Auto Ban: Repeat offender%'");
  });

  it("only targets repeat-offender reasons, not real takedowns", () => {
    expect(sql).not.toContain("like 'Auto Ban: Reported%'");
    expect(sql).not.toContain("like 'Auto Ban: Same file%'");
  });

  it("clears orphaned hidden flags on videos", () => {
    expect(sql).toContain("update public.videos v");
    expect(sql).toContain("hidden_at = null");
  });

  it("sweeps stale cascade triggers off other content tables", () => {
    expect(sql).toContain("_repeat_offender");
    expect(sql).toContain("drop trigger if exists %I on public.%I");
  });

  it("is idempotent: every drop is guarded", () => {
    const drops = sql.match(/drop (trigger|function) if exists/g) ?? [];
    const bareDrops = sql.match(/drop (trigger|function) (?!if exists)/g) ?? [];
    expect(drops.length).toBeGreaterThan(0);
    expect(bareDrops).toHaveLength(0);
  });

  it("does not touch the one-report or three-report rules", () => {
    expect(sql).not.toContain("reports_autohide");
    expect(sql).not.toContain("safety_reporter_trusted");
  });
});
