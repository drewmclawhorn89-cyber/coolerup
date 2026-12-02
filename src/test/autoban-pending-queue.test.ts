import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * "Pending" used to be a dead end: a queue row was only ever cleared by a pixel
 * scan, and a pixel scan needs an API key. With no key the queue grew forever
 * and nothing was hidden. These tests pin the key-free resolver.
 */

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const MIGRATION = "supabase/migrations/20261322000000_autoban_resolve_pending.sql";
const RUNNER = "src/lib/safetyScan.server.ts";
const ROUTE = "src/routes/api/moderation/scan.ts";
const ADMIN = "src/routes/admin.tsx";

describe("pending queue resolves without a visual provider", () => {
  const sql = read(MIGRATION);

  it("defines the resolver, requeue and stats functions", () => {
    expect(sql).toContain("create or replace function public.safety_media_resolve_pending");
    expect(sql).toContain("create or replace function public.safety_media_requeue");
    expect(sql).toContain("create or replace function public.safety_media_queue_stats");
  });

  it("only touches pending rows", () => {
    expect(sql).toMatch(/where q\.status = 'pending'/);
  });

  it("hides a video at 2 distinct serious reporters", () => {
    expect(sql).toContain("count(distinct rep.reporter_id)");
    expect(sql).toContain(">= 2");
    expect(sql).toContain("'nudity', 'sexual', 'minor', 'violence', 'hate'");
    expect(sql).toContain("coalesce(rep.status, '') <> 'dismissed'");
  });

  it("goes through safety_takedown so the audit row and guards apply", () => {
    expect(sql).toContain("perform public.safety_takedown(");
    expect(sql).toContain(
      "'Auto Ban: Reported by ' || v_reporters || ' people (media unverified)'",
    );
  });

  it("marks unscannable rows skipped instead of leaving them pending", () => {
    expect(sql).toContain("status = 'skipped'");
    expect(sql).toContain("'no visual provider configured'");
  });

  it("gives up after 5 attempts rather than retrying forever", () => {
    expect(sql).toContain("coalesce(r.attempts, 0) >= 5");
    expect(sql).toContain("status = 'error'");
  });

  it("requeue resets skipped and errored rows", () => {
    expect(sql).toMatch(/where status in \('skipped', 'error'\)/);
    expect(sql).toContain("attempts = 0");
  });

  it("is service-role only", () => {
    expect(sql).toContain(
      "revoke all on function public.safety_media_resolve_pending(integer) from public, anon, authenticated;",
    );
  });

  it("backfills the existing backlog", () => {
    expect(sql).toContain("v_result := public.safety_media_resolve_pending(5000)");
  });

  it("swallows a backfill failure so the migration never blocks", () => {
    expect(sql).toContain("exception when others then");
    expect(sql).toContain("raise warning 'resolve_pending backfill failed");
  });
});

describe("scan runner falls back to the report resolver", () => {
  const runner = read(RUNNER);

  it("exports the new helpers", () => {
    expect(runner).toContain("export async function resolvePendingWithoutProvider");
    expect(runner).toContain("export async function requeueMedia");
    expect(runner).toContain("export async function queueStats");
  });

  it("no longer bails out when no provider is configured", () => {
    expect(runner).not.toContain("return { ...summary, ok: false };");
    expect(runner).toContain("const resolved = await resolvePendingWithoutProvider(limit);");
  });

  it("calls the resolver RPC with the right name", () => {
    expect(runner).toContain('db.rpc("safety_media_resolve_pending"');
    expect(runner).toContain('db.rpc("safety_media_requeue"');
    expect(runner).toContain('db.rpc("safety_media_queue_stats"');
  });
});

describe("scan route exposes the new actions", () => {
  const route = read(ROUTE);

  it("accepts resolve and requeue", () => {
    expect(route).toContain('"queue" | "sweep" | "status" | "resolve" | "requeue"');
  });

  it("gates resolve to admins", () => {
    expect(route).toMatch(/action === "resolve"[\s\S]{0,200}Admins only/);
  });

  it("returns queue stats with status", () => {
    expect(route).toContain("queue: await queueStats()");
  });
});

describe("admin panel surfaces the stalled queue honestly", () => {
  const admin = read(ADMIN);

  it("has a clear-queue button", () => {
    expect(admin).toContain("Clear queue without a key");
    expect(admin).toContain('void call("resolve")');
  });

  it("shows done / skipped / error counts", () => {
    expect(admin).toContain('String(queue["skipped"] ?? 0)');
    expect(admin).toContain('String(queue["error"] ?? 0)');
  });

  it("explains that items clear on the first report when no key is set", () => {
    expect(admin).toContain("they clear on the first report");
  });
});
