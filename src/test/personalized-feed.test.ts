import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The For You order favors creators a person watches more and videos matching
 * what they searched for, while every visible video stays in the list.
 */
const MIGRATIONS = "drizzle/migrations";
const applied = readdirSync(MIGRATIONS).find((f) => f.includes("personalized_feed"));
const migrationPath = applied ? `${MIGRATIONS}/${applied}` : process.env["FEED_SQL"];

const uuid = (prefix: string, n: number) =>
  `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const viewer = uuid("a", 1);
const favorite = uuid("b", 1);
const other = uuid("c", 1);
const db = new PGlite();

async function orderFor(uid: string | null): Promise<string[]> {
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [uid ?? ""]);
  await db.exec(`SET ROLE ${uid ? "authenticated" : "anon"}`);
  const res = await db.query<{ ids: string[] }>("SELECT public.personalized_feed_ids() AS ids");
  await db.exec("RESET ROLE");
  return res.rows[0]?.ids ?? [];
}

beforeAll(async () => {
  if (!migrationPath || !existsSync(migrationPath)) throw new Error("feed migration not found");
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    CREATE TABLE public.videos(id uuid PRIMARY KEY, user_id uuid, username text, caption text,
      hidden boolean DEFAULT false, hidden_at timestamptz, is_private boolean DEFAULT false);
    CREATE TABLE public.video_views(video_id uuid, user_id uuid, viewer_id uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE public.likes(video_id uuid, user_id uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE public.search_history(user_id uuid, query text, query_key text, created_at timestamptz DEFAULT now());
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
    GRANT SELECT ON public.videos TO anon, authenticated;
    ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "read" ON public.videos FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY "guard" ON public.videos AS RESTRICTIVE FOR SELECT TO anon, authenticated USING (hidden_at IS NULL);

    INSERT INTO public.videos(id, user_id, username, caption)
      SELECT ('b0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${favorite}', 'favorite', 'clip ' || g
      FROM generate_series(100, 199) g;
    INSERT INTO public.videos(id, user_id, username, caption)
      SELECT ('c0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${other}', 'other',
             CASE WHEN g < 220 THEN 'funny cats ' || g ELSE 'clip ' || g END
      FROM generate_series(200, 299) g;
    INSERT INTO public.videos(id, user_id, username, caption, hidden) VALUES ('${uuid("d", 1)}', '${other}', 'other', 'taken down', true);
    INSERT INTO public.videos(id, user_id, username, caption, is_private) VALUES ('${uuid("d", 2)}', '${other}', 'other', 'private post', true);
    INSERT INTO public.video_views(video_id, user_id, viewer_id, created_at)
      SELECT ('b0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${favorite}', '${viewer}', now() - interval '10 days'
      FROM generate_series(100, 119) g;
  `);
  await db.exec(readFileSync(migrationPath, "utf8"));
}, 120_000);
afterAll(async () => {
  await db.close();
});

describe("personalized For You order", () => {
  it("gives signed-out visitors every visible video and nothing hidden or private", async () => {
    const ids = await orderFor(null);
    expect(ids).toHaveLength(200);
    expect(new Set(ids).size).toBe(200);
    expect(ids).not.toContain(uuid("d", 1));
    expect(ids).not.toContain(uuid("d", 2));
  });

  it("puts the creator a person watches most near the top, without dropping anyone else", async () => {
    const ids = await orderFor(viewer);
    expect(ids).toHaveLength(200);
    const top = ids.slice(0, 50).filter((id) => id.startsWith("b")).length;
    // An even shuffle would give about 25 of the first 50; 20 views push it far higher.
    expect(top).toBeGreaterThanOrEqual(33);
    expect(ids.some((id) => id.startsWith("c"))).toBe(true);
  });

  it("brings up videos matching a recent search", async () => {
    await db.query("DELETE FROM public.video_views");
    await db.query("INSERT INTO public.search_history(user_id, query, query_key) VALUES ($1,'#Cats','#cats')", [viewer]);
    let hits = 0;
    for (let run = 0; run < 5; run++) {
      const ids = await orderFor(viewer);
      hits += ids.slice(0, 40).filter((id) => {
        const n = Number(id.slice(-12));
        return id.startsWith("c") && n < 220;
      }).length;
    }
    // 20 matching videos out of 200: an even shuffle averages 4 in the first 40.
    expect(hits / 5).toBeGreaterThanOrEqual(7);
  });

  it("pushes up videos that are blowing up, for signed-out visitors too", async () => {
    await db.exec(`
      INSERT INTO public.likes(video_id, user_id)
        SELECT ('c0000000-0000-4000-8000-' || lpad(v::text, 12, '0'))::uuid, gen_random_uuid()
        FROM generate_series(280, 289) v, generate_series(1, 6) n;
      INSERT INTO public.likes(video_id, user_id, created_at)
        SELECT ('c0000000-0000-4000-8000-' || lpad(v::text, 12, '0'))::uuid, gen_random_uuid(), now() - interval '30 days'
        FROM generate_series(290, 299) v, generate_series(1, 6) n;
    `);
    let hot = 0;
    let stale = 0;
    for (let run = 0; run < 6; run++) {
      const top = (await orderFor(null)).slice(0, 40);
      hot += top.filter((id) => Number(id.slice(-12)) >= 280 && Number(id.slice(-12)) <= 289).length;
      stale += top.filter((id) => Number(id.slice(-12)) >= 290).length;
    }
    // 10 trending videos out of 200: an even shuffle averages 2 in the first 40.
    expect(hot / 6).toBeGreaterThanOrEqual(4);
    // Likes from a month ago no longer count as blowing up.
    expect(hot).toBeGreaterThan(stale);
  });

  it("changes the order every time", async () => {
    const a = await orderFor(viewer);
    const b = await orderFor(viewer);
    expect(a).not.toEqual(b);
  });
});
