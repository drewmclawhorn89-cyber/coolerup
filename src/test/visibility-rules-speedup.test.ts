import { PGlite } from "@electric-sql/pglite";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The speed-up rewrites who-can-see-what rules so they run once per request
 * instead of once per row. It must not change what anyone can see: this loads
 * the rules as they were, records what each kind of viewer sees, applies the
 * speed-up, and compares.
 */
const MIGRATIONS = "drizzle/migrations";
const applied = readdirSync(MIGRATIONS).find((f) => f.includes("faster_visibility_rules"));
const fallback = process.env["PERF_SQL"];
const migrationPath = applied ? `${MIGRATIONS}/${applied}` : fallback;

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const privateOwner = id(1);
const follower = id(2);
const stranger = id(3);
const admin = id(4);
const bannedById = id(5);
const bannedByName = id(6);
const publicOwner = id(7);

const db = new PGlite();
const TABLES = ["videos", "full_videos", "likes", "reposts", "comments", "full_video_comments"] as const;
type Snapshot = Record<string, Record<string, string[]>>;
const viewers: Record<string, string | null> = {
  signedOut: null,
  privateOwner,
  follower,
  stranger,
  admin,
  bannedById,
};

async function snapshot(): Promise<Snapshot> {
  const out: Snapshot = {};
  for (const [name, uid] of Object.entries(viewers)) {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [uid ?? ""]);
    await db.exec(`SET ROLE ${uid ? "authenticated" : "anon"}`);
    const seen: Record<string, string[]> = {};
    for (const table of TABLES) {
      const rows = await db.query<{ label: string }>(`SELECT label FROM public.${table} ORDER BY label`);
      seen[table] = rows.rows.map((r) => r.label);
    }
    await db.exec("RESET ROLE");
    out[name] = seen;
  }
  return out;
}

let before: Snapshot;
let after: Snapshot;

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    CREATE TYPE public.app_role AS ENUM ('admin','moderator','user');
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, handle text, is_private boolean DEFAULT false);
    CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
    CREATE TABLE public.follows(follower_id uuid, following_username text);
    CREATE TABLE public.banned_users(user_id uuid, username text, is_permanent boolean DEFAULT false, expires_at timestamptz);
    CREATE TABLE public.videos(id serial PRIMARY KEY, label text, user_id uuid, username text, is_private boolean);
    CREATE TABLE public.full_videos(id serial PRIMARY KEY, label text, user_id uuid, username text, is_private boolean);
    CREATE TABLE public.likes(label text, user_id uuid);
    CREATE TABLE public.reposts(label text, user_id uuid);
    CREATE TABLE public.comments(label text, video_id int);
    CREATE TABLE public.full_video_comments(label text, video_id int);
    CREATE TABLE public.saved_videos(label text, user_id uuid);

    CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER AS $$
      SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
    CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      select auth.uid() is not null and public.has_role(auth.uid(), 'admin') $$;
    CREATE FUNCTION public.is_admin_uid(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      select exists (select 1 from public.user_roles where user_id = _uid and role::text in ('admin','owner','moderator')) $$;
    CREATE FUNCTION public.is_owner_uid(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$ select false $$;
    CREATE FUNCTION public.norm_handle(_handle text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
      select lower(regexp_replace(btrim(coalesce(_handle, '')), '^@+', '')) $$;
    CREATE FUNCTION public.is_banned_uid(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      select exists (
        select 1 from public.profiles p
        join public.banned_users b on public.norm_handle(b.username) = public.norm_handle(p.handle)
        where p.id = _uid and (b.is_permanent or b.expires_at is null or b.expires_at > now())
      ) $$;
    CREATE FUNCTION public.account_is_banned(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
      select coalesce((
        select exists (
          select 1 from public.banned_users b
          where (
              (_uid is not null and b.user_id = _uid)
              or (
                _uid is not null
                and btrim(coalesce(b.username, '')) <> ''
                and regexp_replace(lower(btrim(b.username)), '^@+', '') = (
                  select regexp_replace(lower(btrim(p.handle)), '^@+', '')
                  from public.profiles p where p.id = _uid
                )
              )
            )
            and (b.is_permanent or b.expires_at is null or b.expires_at > now())
        )
      ), false) $$;
    CREATE FUNCTION public.is_approved_follower(_owner_id uuid, _owner_handle text, _viewer_id uuid) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER AS $$
      select case
        when _viewer_id is null then false
        when _owner_id is not null and _viewer_id = _owner_id then true
        else exists (
          select 1 from public.follows f
          where f.follower_id = _viewer_id
            and (
              (coalesce(btrim(_owner_handle), '') <> ''
                and lower(f.following_username) = regexp_replace(lower(btrim(_owner_handle)), '^@+', ''))
              or (_owner_id is not null and exists (
                select 1 from public.profiles p
                where p.id = _owner_id and lower(f.following_username) = lower(p.handle)))
            )
        )
      end $$;
    CREATE FUNCTION public.can_view_account(_owner_id uuid, _owner_handle text, _viewer_id uuid) RETURNS boolean
      LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
    declare
      v_owner_id uuid;
      v_handle text;
      v_is_private boolean := false;
    begin
      if _owner_id is not null then
        select p.id, p.handle, coalesce(p.is_private, false) into v_owner_id, v_handle, v_is_private
          from public.profiles p where p.id = _owner_id limit 1;
      elsif coalesce(btrim(_owner_handle), '') <> '' then
        select p.id, p.handle, coalesce(p.is_private, false) into v_owner_id, v_handle, v_is_private
          from public.profiles p
         where lower(p.handle) = regexp_replace(lower(btrim(_owner_handle)), '^@+', '') limit 1;
      end if;
      if not coalesce(v_is_private, false) then return true; end if;
      if _viewer_id is null then return false; end if;
      if v_owner_id is not null and _viewer_id = v_owner_id then return true; end if;
      if public.is_admin() then return true; end if;
      return public.is_approved_follower(v_owner_id, coalesce(v_handle, _owner_handle), _viewer_id);
    end $$;

    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon, authenticated;
    GRANT INSERT ON public.saved_videos TO authenticated;

    ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.full_videos ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.reposts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.full_video_comments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.saved_videos ENABLE ROW LEVEL SECURITY;

    CREATE POLICY "read" ON public.videos FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY "private account videos hidden" ON public.videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (can_view_account(user_id, username, auth.uid()));
    CREATE POLICY "banned authors are hidden" ON public.videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING ((user_id IS NULL) OR (NOT account_is_banned(user_id)) OR has_role(auth.uid(), 'admin'::app_role));
    CREATE POLICY "videos_private_guard" ON public.videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING ((COALESCE(is_private, false) = false) OR (user_id = auth.uid()) OR is_admin_uid(auth.uid()) OR is_owner_uid(auth.uid()));

    CREATE POLICY "read" ON public.full_videos FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY "private account full_videos hidden" ON public.full_videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (can_view_account(user_id, username, auth.uid()));
    CREATE POLICY "banned authors are hidden" ON public.full_videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING ((user_id IS NULL) OR (NOT account_is_banned(user_id)) OR has_role(auth.uid(), 'admin'::app_role));
    CREATE POLICY "full_videos_private_guard" ON public.full_videos AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING ((COALESCE(is_private, false) = false) OR (user_id = auth.uid()) OR is_admin_uid(auth.uid()) OR is_owner_uid(auth.uid()));

    CREATE POLICY "read" ON public.likes FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY "private account likes hidden" ON public.likes AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (can_view_account(user_id, NULL::text, auth.uid()));
    CREATE POLICY "read" ON public.reposts FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY "private account reposts hidden" ON public.reposts AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (can_view_account(user_id, NULL::text, auth.uid()));

    CREATE POLICY "comments on visible videos" ON public.comments FOR SELECT TO anon, authenticated
      USING (EXISTS (SELECT 1 FROM videos v WHERE v.id = comments.video_id));
    CREATE POLICY "private account video comments hidden" ON public.comments AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (NOT (EXISTS (SELECT 1 FROM videos v WHERE v.id = comments.video_id AND NOT can_view_account(v.user_id, v.username, auth.uid()))));
    CREATE POLICY "full video comments on visible videos" ON public.full_video_comments FOR SELECT TO anon, authenticated
      USING (EXISTS (SELECT 1 FROM full_videos fv WHERE fv.id = full_video_comments.video_id));
    CREATE POLICY "private account full video comments hidden" ON public.full_video_comments AS RESTRICTIVE FOR SELECT TO anon, authenticated
      USING (NOT (EXISTS (SELECT 1 FROM full_videos v WHERE v.id = full_video_comments.video_id AND NOT can_view_account(v.user_id, v.username, auth.uid()))));

    CREATE POLICY "own" ON public.saved_videos FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
    CREATE POLICY "banned users blocked" ON public.saved_videos AS RESTRICTIVE FOR ALL TO authenticated
      USING (NOT is_banned_uid(auth.uid())) WITH CHECK (NOT is_banned_uid(auth.uid()));

    INSERT INTO public.profiles(id, handle, is_private) VALUES
      ('${privateOwner}','secret',true), ('${follower}','fan',false), ('${stranger}','stranger',false),
      ('${admin}','boss',false), ('${bannedById}','badid',false), ('${bannedByName}','badname',false),
      ('${publicOwner}','open',false);
    INSERT INTO public.user_roles VALUES ('${admin}','admin');
    INSERT INTO public.follows VALUES ('${follower}','secret');
    INSERT INTO public.banned_users(user_id, username, is_permanent, expires_at) VALUES
      ('${bannedById}', null, true, null),
      (null, '@BadName', false, null),
      (null, 'open', false, now() - interval '1 day');
  `);
  for (const table of ["videos", "full_videos"]) {
    await db.exec(`
      INSERT INTO public.${table}(id, label, user_id, username, is_private) VALUES
        (1,'public',        '${publicOwner}','open',false),
        (2,'private-acct',  '${privateOwner}','secret',false),
        (3,'private-handle', null,'@Secret',null),
        (4,'no-owner',       null,'',null),
        (5,'banned-id',     '${bannedById}','badid',false),
        (6,'banned-name',   '${bannedByName}','badname',false),
        (7,'private-post',  '${publicOwner}','open',true),
        (8,'unknown-owner', '${id(9)}','ghost',false);
    `);
  }
  await db.exec(`
    INSERT INTO public.likes VALUES ('device',null),('by-private','${privateOwner}'),('by-public','${publicOwner}');
    INSERT INTO public.reposts VALUES ('by-private','${privateOwner}'),('by-public','${publicOwner}');
    INSERT INTO public.comments VALUES ('on-public',1),('on-private',2),('on-private-handle',3);
    INSERT INTO public.full_video_comments VALUES ('on-public',1),('on-private',2),('on-private-handle',3);
    INSERT INTO public.saved_videos VALUES ('s1','${stranger}'),('b1','${bannedByName}');
  `);
  before = await snapshot();
  if (!migrationPath || !existsSync(migrationPath)) throw new Error("speed-up migration file not found");
  await db.exec(readFileSync(migrationPath, "utf8"));
  after = await snapshot();
}, 120_000);
afterAll(async () => {
  await db.close();
});

describe("faster visibility rules", () => {
  it("shows every kind of viewer exactly what they saw before", () => {
    expect(after).toEqual(before);
  });

  it("hides a private account's videos, likes and comments from strangers and signed-out visitors", () => {
    for (const viewer of ["stranger", "signedOut"]) {
      expect(after[viewer]?.["videos"]).toEqual(["no-owner", "public", "unknown-owner"]);
      expect(after[viewer]?.["likes"]).toEqual(["by-public", "device"]);
      expect(after[viewer]?.["comments"]).toEqual(["on-public"]);
    }
  });

  it("lets the owner and an accepted follower see the private account", () => {
    expect(after["follower"]?.["videos"]).toContain("private-acct");
    expect(after["follower"]?.["videos"]).toContain("private-handle");
    expect(after["privateOwner"]?.["reposts"]).toContain("by-private");
  });

  it("keeps banned authors hidden from everyone except admins", () => {
    expect(after["follower"]?.["videos"]).not.toContain("banned-id");
    expect(after["follower"]?.["videos"]).not.toContain("banned-name");
    expect(after["admin"]?.["videos"]).toEqual(
      expect.arrayContaining(["banned-id", "banned-name", "private-post", "private-acct"]),
    );
  });

  it("still locks a banned account out of its own saved list", async () => {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [bannedByName]);
    await db.exec("SET ROLE authenticated");
    const rows = await db.query("SELECT label FROM public.saved_videos");
    await expect(
      db.query("INSERT INTO public.saved_videos VALUES ('b2',$1)", [bannedByName]),
    ).rejects.toThrow();
    await db.exec("RESET ROLE");
    expect(rows.rows).toHaveLength(0);
  });
});
