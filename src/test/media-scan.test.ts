import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  isFlagged,
  isStorageRef,
  storagePathOf,
  verdictScore,
  worstFrame,
} from "@/lib/safetyScan.server";

/**
 * Auto Ban's visual half never actually ran, and even if it had it would have
 * failed twice over:
 *
 *   1. the queue stores `storage:<path>` for a PRIVATE bucket, which the
 *      provider cannot download, so every scan errored out;
 *   2. Sightengine's video endpoint reports per sampled frame in `frames[]`,
 *      but the code only read the top-level keys, so a video could never score
 *      above zero no matter what it showed.
 *
 * These tests pin both fixes plus the new key-free report safety net.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("storage references", () => {
  it("recognises a private bucket reference", () => {
    expect(isStorageRef("storage:videos/abc/def.mp4")).toBe(true);
    expect(isStorageRef("https://cdn.example.com/a.mp4")).toBe(false);
    expect(isStorageRef("")).toBe(false);
  });

  it("extracts the object path", () => {
    expect(storagePathOf("storage:videos/abc/def.mp4")).toBe("videos/abc/def.mp4");
    expect(storagePathOf("storage:   ")).toBeNull();
    expect(storagePathOf("https://cdn.example.com/a.mp4")).toBeNull();
  });
});

describe("video frame aggregation", () => {
  const frame = (sexual: number, gore = 0) => ({
    nudity: { sexual_activity: sexual, sexual_display: sexual },
    gore: { prob: gore },
  });

  it("returns the top-level verdict when there are no frames", () => {
    const verdict = { nudity: { sexual_activity: 0.1 } };
    expect(worstFrame(verdict)).toBe(verdict);
  });

  it("picks the worst frame, not the first or the average", () => {
    const verdict = {
      frames: [frame(0.02), frame(0.91), frame(0.3)],
      provider: "sightengine",
    };
    const worst = worstFrame(verdict);
    expect(worst.nudity?.sexual_activity).toBe(0.91);
    expect(worst.provider).toBe("sightengine");
    expect(worst.frames).toBeUndefined();
  });

  it("scores the worst frame high enough to be flagged", () => {
    const verdict = { frames: [frame(0.01), frame(0.95)] };
    expect(verdictScore(worstFrame(verdict))).toBeGreaterThanOrEqual(0.55);
    expect(isFlagged(worstFrame(verdict))).toBe(true);
  });

  it("does not flag a clean video", () => {
    const verdict = { frames: [frame(0.01), frame(0.04), frame(0.0)] };
    expect(isFlagged(worstFrame(verdict))).toBe(false);
  });

  it("counts gore and violence, not just nudity", () => {
    expect(verdictScore({ gore: { prob: 0.8 } })).toBeCloseTo(0.8);
    expect(verdictScore({ violence: { prob: 0.7 } })).toBeCloseTo(0.7);
    expect(isFlagged({ gore: { prob: 0.8 } })).toBe(true);
  });

  it("honours an explicit provider flag", () => {
    expect(isFlagged({ flagged: true })).toBe(true);
    expect(isFlagged({ explicit: true })).toBe(true);
  });
});

describe("scan runner wiring", () => {
  const runner = read("src/lib/safetyScan.server.ts");

  it("resolves storage references to signed URLs before calling the provider", () => {
    expect(runner).toContain("createSignedUrl");
    expect(runner).toContain("toFetchableUrl");
    expect(runner).toMatch(/const fetchable = await toFetchableUrl\(row\.media_url\)/);
  });

  it("sends the worst frame to safety_apply_media_verdict", () => {
    expect(runner).toMatch(/_verdict: worstFrame\(verdict\)/);
  });

  it("marks a row failed instead of silently dropping it", () => {
    expect(runner).toContain("safety_media_failed");
  });
});

describe("uploads kick a scan", () => {
  const loop = read("src/lib/loop.ts");

  it("kicks the scanner after both upload paths", () => {
    expect(loop).toContain('import { kickMediaScan } from "./safetyScan";');
    const kicks = loop.match(/void kickMediaScan\(id\)/g) ?? [];
    expect(kicks.length).toBeGreaterThanOrEqual(2);
  });
});

describe("moderate-media edge function parity", () => {
  const fn = read("supabase/functions/moderate-media/index.ts");

  it("signs private bucket paths", () => {
    expect(fn).toContain("STORAGE_PREFIX");
    expect(fn).toContain("/storage/v1/object/sign/");
    expect(fn).toMatch(/toFetchableUrl\(row\.media_url\)/);
  });

  it("aggregates frames", () => {
    expect(fn).toContain("function worstFrame");
    expect(fn).toMatch(/_verdict: worstFrame\(verdict\)/);
  });
});

describe("report autohide migration", () => {
  const sql = read("supabase/migrations/20261320000000_report_autohide.sql");

  it("only reacts to serious reasons", () => {
    expect(sql).toContain("'nudity', 'sexual', 'minor', 'violence', 'hate'");
  });

  it("requires three distinct reporters", () => {
    expect(sql).toContain("count(distinct r.reporter_id)");
    expect(sql).toContain("< 3");
  });

  it("ignores dismissed reports", () => {
    expect(sql).toContain("<> 'dismissed'");
  });

  it("goes through safety_takedown so the audit row is written too", () => {
    expect(sql).toContain("perform public.safety_takedown(");
    expect(sql).toContain("'Auto Ban: Reported by '");
  });

  it("never loses a report when moderation fails", () => {
    expect(sql).toContain("exception when others then");
    expect(sql).toContain("return new;");
  });

  it("installs the AFTER INSERT trigger", () => {
    expect(sql).toContain("create trigger reports_autohide");
    expect(sql).toMatch(/after insert on public\.reports/);
  });
});
