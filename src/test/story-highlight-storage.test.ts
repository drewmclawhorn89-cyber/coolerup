import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const visitor = "22222222-2222-4222-8222-222222222222";
beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, handle text, username text, is_private boolean DEFAULT false, is_banned boolean DEFAULT false, hidden boolean DEFAULT false);
    CREATE TABLE public.stories(id uuid PRIMARY KEY);
    CREATE TABLE public.follows(follower_id uuid,following_username text);
    CREATE FUNCTION public.is_banned_uid(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.account_id_approved(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE FUNCTION public.is_owner_uid(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.am_classify(text,text) RETURNS text LANGUAGE sql AS $$ SELECT null::text $$;
    INSERT INTO public.profiles(id,handle) VALUES ('${owner}','owner'),('${visitor}','visitor');
  `);
  await db.exec(readFileSync("drizzle/migrations/0054_enable_story_highlight_storage.sql", "utf8"));
}, 60_000);
afterAll(async () => { await db.close(); });

describe("applied highlight storage", () => {
  it("saves a highlight and media item and updates its cover", async () => {
    const highlight = await db.query<{ id: string }>("INSERT INTO public.story_highlights(user_id,username,title) VALUES ($1,'owner','Trips') RETURNING id", [owner]);
    const id = highlight.rows[0]!.id;
    await db.query("INSERT INTO public.story_highlight_items(highlight_id,user_id,media_url,media_type) VALUES ($1,$2,'storage:test.jpg','image')", [id,owner]);
    const saved = await db.query<{ cover_url: string }>("SELECT cover_url FROM public.story_highlights WHERE id=$1", [id]);
    expect(saved.rows[0]?.cover_url).toBe("storage:test.jpg");
    await db.query("DELETE FROM public.story_highlights WHERE id=$1",[id]);
    const items = await db.query("SELECT id FROM public.story_highlight_items WHERE highlight_id=$1",[id]);
    expect(items.rows).toHaveLength(0);
  });

  it("keeps private highlights locked until the viewer follows, while allowing owner access", async () => {
    await db.query("UPDATE public.profiles SET is_private=true WHERE id=$1",[owner]);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[visitor]);
    const canView = async () => (await db.query<{ allowed: boolean }>("SELECT public.can_view_story_highlight($1) AS allowed",[owner])).rows[0]?.allowed;
    expect(await canView()).toBe(false);
    await db.query("INSERT INTO public.follows VALUES ($1,'owner')",[visitor]);
    expect(await canView()).toBe(true);
    await db.query("DELETE FROM public.follows WHERE follower_id=$1",[visitor]);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[owner]);
    expect(await canView()).toBe(true);
  });
});