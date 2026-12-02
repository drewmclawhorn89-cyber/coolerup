import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { fileFingerprint } from "@/lib/loop";

/**
 * Auto Ban has to work on a fresh deploy, where no visual-moderation API key
 * exists yet. These tests pin the three key-free mechanisms and the upload
 * wiring that feeds them:
 *
 *   1. a file fingerprint on every upload, so a removed file cannot be
 *      re-uploaded,
 *   2. a repeat-offender rule that hides the rest of an account after 3
 *      removals,
 *   3. a wider word-boundary text list.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261321000000_autoban_zero_config.sql";

describe("file fingerprints", () => {
  it("is stable for the same bytes", async () => {
    const a = new Blob([new Uint8Array(4096).fill(7)]);
    const b = new Blob([new Uint8Array(4096).fill(7)]);
    const [fa, fb] = await Promise.all([fileFingerprint(a), fileFingerprint(b)]);
    expect(fa).toBeTruthy();
    expect(fa).toBe(fb);
    expect(fa).toMatch(/^[0-9a-f]{32,64}$/);
  });

  it("changes when the content changes", async () => {
    const a = new Blob([new Uint8Array(4096).fill(1)]);
    const b = new Blob([new Uint8Array(4096).fill(2)]);
    expect(await fileFingerprint(a)).not.toBe(await fileFingerprint(b));
  });

  it("changes when only the length changes", async () => {
    const a = new Blob([new Uint8Array(4096).fill(1)]);
    const b = new Blob([new Uint8Array(8192).fill(1)]);
    expect(await fileFingerprint(a)).not.toBe(await fileFingerprint(b));
  });

  it("returns null for an empty file instead of throwing", async () => {
    expect(await fileFingerprint(new Blob([]))).toBeNull();
  });
});

describe("upload wiring", () => {
  const loop = read("src/lib/loop.ts");

  it("exports the fingerprint helper", () => {
    expect(loop).toContain("export async function fileFingerprint");
  });

  it("fingerprints every upload path", () => {
    const calls = loop.match(/fileFingerprint\(/g) ?? [];
    // definition + uploadVideo + uploadRecording + the edit paths
    expect(calls.length).toBeGreaterThanOrEqual(4);
  });

  it("stores the hash on the row", () => {
    expect(loop).toMatch(/content_hash: fingerprint/);
    expect(loop).toMatch(/content_hash: replacementFingerprint/);
  });

  it("degrades gracefully when the column has not been migrated yet", () => {
    expect(loop).toMatch(/\/content_hash\/i\.test\(errText\)/);
  });
});

describe("zero-config migration", () => {
  const sql = read(MIGRATION);

  it("adds the fingerprint column and indexes", () => {
    expect(sql).toContain("add column if not exists content_hash text");
    expect(sql).toContain("videos_hidden_hash_idx");
  });

  it("hides a re-upload of an already-removed file", () => {
    expect(sql).toContain("create or replace function public.safety_fingerprint_guard()");
    expect(sql).toContain("'Auto Ban: Same file as a removed video'");
    expect(sql).toMatch(/create trigger videos_fingerprint_guard\s+after insert on public\.videos/);
  });

  it("only matches fingerprints that are actually hidden", () => {
    expect(sql).toMatch(
      /v\.content_hash = _hash\s+and \(v\.hidden_at is not null or coalesce\(v\.hidden, false\)\)/,
    );
  });

  it("hides the rest of an account after 3 removals", () => {
    expect(sql).toContain("create or replace function public.safety_repeat_offender()");
    expect(sql).toContain("if coalesce(v_count, 0) < 3 then");
    expect(sql).toContain("'Auto Ban: Repeat offender ('");
  });

  it("guards the repeat-offender loop against trigger recursion", () => {
    expect(sql).toContain("coolerup.repeat_offender");
    expect(sql).toMatch(/current_setting\('coolerup\.repeat_offender', true\)/);
  });

  it("only fires the repeat rule when a row transitions to hidden", () => {
    expect(sql).toMatch(/if new\.hidden_at is null or old\.hidden_at is not null then/);
  });

  it("catches the terms the old classifier missed, with word boundaries", () => {
    expect(sql).toContain("public.safety_extra_reason");
    expect(sql).toContain("onlyfans");
    expect(sql).toMatch(/\\m\(porn\|/);
    // Word boundaries are what keep "Essex" and "sexton" out.
    expect(sql).toContain("\\M");
  });

  it("applies the extra scan to videos and comments", () => {
    expect(sql).toContain("('videos',      'video')");
    expect(sql).toContain("('comments',    'comment')");
  });

  it("hides videos that already have 3+ serious reports", () => {
    expect(sql).toContain("having count(distinct rep.reporter_id) >= 3");
    expect(sql).toContain("zero-config Auto Ban backfill hid");
  });

  it("sends every hide through safety_takedown so the audit row exists", () => {
    const takedowns = sql.match(/perform public\.safety_takedown\(/g) ?? [];
    expect(takedowns.length).toBeGreaterThanOrEqual(3);
  });

  it("never lets a moderation error break the caller", () => {
    expect(sql).toContain("exception when others then");
    expect(sql).toMatch(/raise warning/);
  });
});
