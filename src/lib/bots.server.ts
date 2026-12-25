/** Server-only helpers for clearly labeled bot accounts. Every bot is listed in public.bot_accounts so the app shows a "Bot" badge. */
const FIRST = [
  "Pixel",
  "Echo",
  "Nova",
  "Sunny",
  "Comet",
  "Mango",
  "Breezy",
  "Ziggy",
  "Luna",
  "Rocket",
  "Waffles",
  "Sprout",
];
const LAST = ["Bot", "Buddy", "Helper", "Fan", "Scout", "Pal"];
const COMMENTS = [
  "Love this! 🔥",
  "This made my day 😄",
  "So good, watched it twice",
  "Great vibes ✨",
  "Okay this is awesome",
  "Underrated post 👏",
  "Can't stop watching this",
  "Nice one! 💯",
];
const MAX_BOTS = 100;

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)] as T;
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Creates one new bot account unless the cap is reached. Returns its handle or null. */
export async function createBotAccount(): Promise<string | null> {
  const db = await admin();
  const { count } = await db.from("bot_accounts").select("user_id", { count: "exact", head: true });
  if ((count ?? 0) >= MAX_BOTS) return null;
  const name = `${pick(FIRST)} ${pick(LAST)}`;
  const handle = `bot_${name.replace(/\s+/g, "").toLowerCase()}${Math.floor(1000 + Math.random() * 9000)}`;
  const { data, error } = await db.auth.admin.createUser({
    email: `${handle}@bots.coolerloop.app`,
    password: crypto.randomUUID() + crypto.randomUUID(),
    email_confirm: true,
    user_metadata: { full_name: `${name} (Bot)`, is_bot: true },
  });
  if (error || !data.user) throw new Error(`Could not create bot: ${error?.message ?? "no user"}`);
  const id = data.user.id;
  const { error: pErr } = await db.from("profiles").upsert(
    {
      id,
      handle,
      username: handle,
      display_name: `${name} (Bot)`,
      bio: "🤖 Automated Coolerup bot account.",
      onboarding_complete: true,
    },
    { onConflict: "id" },
  );
  if (pErr) throw new Error(`Could not save bot profile: ${pErr.message}`);
  const { error: bErr } = await db.from("bot_accounts").insert({ user_id: id, handle });
  if (bErr) throw new Error(`Could not mark bot: ${bErr.message}`);
  return handle;
}

/** Up to 5 random bots each follow one account, comment on one recent video and repost one video. */
export async function runBotActions(): Promise<{
  follows: number;
  comments: number;
  reposts: number;
}> {
  const db = await admin();
  const { data: bots } = await db.from("bot_accounts").select("user_id, handle").limit(100);
  const chosen = [...(bots ?? [])].sort(() => Math.random() - 0.5).slice(0, 5);
  const botIds = new Set((bots ?? []).map((b) => b.user_id));
  const { data: videos } = await db
    .from("videos")
    .select("id, user_id")
    .eq("hidden", false)
    .eq("is_paid", false)
    .order("created_at", { ascending: false })
    .limit(50);
  const { data: people } = await db
    .from("profiles")
    .select("id, handle")
    .eq("is_private", false)
    .eq("is_banned", false)
    .limit(100);
  const humans = (people ?? []).filter((p) => !botIds.has(p.id));
  const vids = (videos ?? []).filter((v) => !v.user_id || !botIds.has(v.user_id));
  let follows = 0,
    comments = 0,
    reposts = 0;
  for (const bot of chosen) {
    if (humans.length) {
      const target = pick(humans);
      const { error } = await db.from("follows").insert({
        follower_id: bot.user_id,
        follower_username: bot.handle,
        following_username: target.handle,
      });
      if (!error) follows++;
    }
    if (vids.length) {
      const v = pick(vids);
      const { error } = await db.from("comments").insert({
        video_id: v.id,
        user_id: bot.user_id,
        username: bot.handle,
        body: pick(COMMENTS),
      });
      if (!error) comments++;
      const r = pick(vids);
      const { error: rErr } = await db
        .from("reposts")
        .insert({ video_id: r.id, user_id: bot.user_id });
      if (!rErr) reposts++;
    }
  }
  return { follows, comments, reposts };
}
