import { supabase } from "@/integrations/supabase/client";
import { untypedDb } from "@/lib/untypedDb";

export type DatingInterestedIn = "Men" | "Women" | "Everyone";
export type DatingAction = "like" | "pass" | "secret_crush";

export type DatingPromptAnswer = {
  question: string;
  answer: string;
};

export type DatingProfile = {
  user_id: string;
  handle: string;
  display_name: string;
  age: number;
  gender: string;
  interested_in: DatingInterestedIn;
  city: string;
  bio: string;
  looking_for: string;
  height: string;
  job_title: string;
  school: string;
  interests: string[];
  prompts: DatingPromptAnswer[];
  photos: string[];
  paused: boolean;
  created_at?: string | undefined;
  updated_at?: string | undefined;
};

export type DatingLikeYouItem = {
  swipe_id: string;
  note: string | null;
  action: DatingAction;
  created_at: string;
  profile: DatingProfile;
};

export type DatingMatchItem = {
  match_id: string;
  created_at: string;
  peer: DatingProfile;
  last_message?: string | null | undefined;
};

export type DatingMessage = {
  id: string;
  match_id: string;
  sender_id: string;
  body: string;
  created_at: string;
};

export type DatingCandidateFilter = {
  interestedIn?: DatingInterestedIn | undefined;
  minAge?: number | undefined;
  maxAge?: number | undefined;
};

export const MAX_SECRET_CRUSHES = 9;
export const MAX_DATING_PHOTOS = 6;
export const MAX_DATING_PHOTO_BYTES = 10 * 1024 * 1024;

export const DATING_GENDERS = ["Woman", "Man", "Non-binary", "Prefer not to say"] as const;

export const DATING_LOOKING_FOR_OPTIONS = [
  "Long-term partner",
  "Long-term, open to short",
  "Short-term fun",
  "New friends",
  "Chatting",
  "Still figuring it out",
] as const;

export const DATING_INTEREST_SUGGESTIONS = [
  "Music",
  "Movies",
  "Coffee",
  "Travel",
  "Fitness",
  "Cooking",
  "Gaming",
  "Dogs",
  "Cats",
  "Photography",
  "Hiking",
  "Concerts",
  "Foodie",
  "Art",
] as const;

export const DATING_PROMPT_QUESTIONS = [
  "The way to win me over is...",
  "My ideal Sunday looks like...",
  "I'm weirdly good at...",
  "Two truths and a lie...",
  "A quick story about my favorite memory...",
  "Looking for someone who...",
] as const;

/** Validates whether a dating profile satisfies Facebook Dating's 18+ and display requirements. */
export function validateDatingProfileInput(input: {
  display_name: string;
  age: number;
}): { ok: true } | { ok: false; error: string } {
  if (!input.display_name.trim()) {
    return { ok: false, error: "Enter a first name or display name." };
  }
  const age = Number(input.age);
  if (!Number.isFinite(age) || age < 18 || age > 120) {
    return { ok: false, error: "You must be 18 or older to use Coolerup Dating." };
  }
  return { ok: true };
}

/** Matches Facebook Dating's `interested_in` filter (`Men`, `Women`, `Everyone`). */
export function matchesDatingPreference(
  candidate: Pick<DatingProfile, "age" | "gender" | "paused">,
  filter: DatingCandidateFilter,
): boolean {
  if (candidate.paused) return false;
  if (filter.minAge !== undefined && candidate.age < filter.minAge) return false;
  if (filter.maxAge !== undefined && candidate.age > filter.maxAge) return false;
  if (!filter.interestedIn || filter.interestedIn === "Everyone") return true;
  const g = (candidate.gender || "").toLowerCase();
  if (filter.interestedIn === "Men") return g === "man" || g === "men";
  if (filter.interestedIn === "Women") return g === "woman" || g === "women";
  return true;
}

function normalizeDatingProfile(row: Record<string, unknown>): DatingProfile {
  const rawPrompts = Array.isArray(row["prompts"]) ? row["prompts"] : [];
  const prompts: DatingPromptAnswer[] = rawPrompts
    .filter((p): p is { question?: unknown; answer?: unknown } =>
      Boolean(p && typeof p === "object"),
    )
    .map((p) => ({
      question: String(p.question ?? ""),
      answer: String(p.answer ?? ""),
    }))
    .filter((p) => p.question && p.answer);

  return {
    user_id: String(row["user_id"] ?? ""),
    handle: String(row["handle"] ?? ""),
    display_name: String(row["display_name"] ?? ""),
    age: Number(row["age"] ?? 18),
    gender: String(row["gender"] ?? "Prefer not to say"),
    interested_in: (row["interested_in"] as DatingInterestedIn) || "Everyone",
    city: String(row["city"] ?? ""),
    bio: String(row["bio"] ?? ""),
    looking_for: String(row["looking_for"] ?? "Long-term partner"),
    height: String(row["height"] ?? ""),
    job_title: String(row["job_title"] ?? ""),
    school: String(row["school"] ?? ""),
    interests: Array.isArray(row["interests"])
      ? row["interests"].map((x) => String(x)).filter(Boolean)
      : [],
    prompts,
    photos: Array.isArray(row["photos"]) ? row["photos"].map((x) => String(x)).filter(Boolean) : [],
    paused: Boolean(row["paused"]),
    created_at: row["created_at"] ? String(row["created_at"]) : undefined,
    updated_at: row["updated_at"] ? String(row["updated_at"]) : undefined,
  };
}

let lastDatingSchemaMissing = false;

export function isDatingSchemaMissingError(
  err: { code?: string | null; message?: string | null } | string | null | undefined,
): boolean {
  if (!err) return false;
  const code = typeof err === "string" ? "" : String(err.code ?? "");
  const msg = typeof err === "string" ? err : String(err.message ?? "");
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    /schema cache/i.test(msg) ||
    /could not find the table.*dating_/i.test(msg) ||
    /relation .*dating_.* does not exist/i.test(msg)
  );
}

export function isDatingSchemaMissing(): boolean {
  return lastDatingSchemaMissing;
}

export async function fetchMyDatingProfile(
  userId: string | null | undefined,
): Promise<DatingProfile | null> {
  if (!userId) return null;
  const { data, error } = await untypedDb
    .from("dating_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    if (isDatingSchemaMissingError(error)) lastDatingSchemaMissing = true;
    return null;
  }
  lastDatingSchemaMissing = false;
  if (!data) return null;
  return normalizeDatingProfile(data as Record<string, unknown>);
}

export async function upsertMyDatingProfile(
  profile: Omit<DatingProfile, "created_at" | "updated_at">,
): Promise<{ ok: boolean; profile?: DatingProfile; error?: string; schemaMissing?: boolean }> {
  const check = validateDatingProfileInput(profile);
  if (!check.ok) return { ok: false, error: check.error };

  const payload = {
    ...profile,
    handle: profile.handle.trim().replace(/^@+/, ""),
    display_name: profile.display_name.trim().slice(0, 60),
    city: profile.city.trim().slice(0, 80),
    bio: profile.bio.trim().slice(0, 500),
    height: profile.height.trim().slice(0, 24),
    job_title: profile.job_title.trim().slice(0, 80),
    school: profile.school.trim().slice(0, 80),
    interests: profile.interests.slice(0, 12),
    prompts: profile.prompts.filter((p) => p.question.trim() && p.answer.trim()).slice(0, 3),
    photos: profile.photos.slice(0, MAX_DATING_PHOTOS),
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await untypedDb
    .from("dating_profiles")
    .upsert(payload, { onConflict: "user_id" })
    .select("*")
    .single();
  if (error) {
    const missing = isDatingSchemaMissingError(error);
    if (missing) lastDatingSchemaMissing = true;
    return {
      ok: false,
      schemaMissing: missing,
      error: missing
        ? "Dating database tables haven't been created in Supabase yet. Run the Dating SQL setup in your Supabase SQL Editor."
        : error.message,
    };
  }
  lastDatingSchemaMissing = false;
  return { ok: true, profile: normalizeDatingProfile(data as Record<string, unknown>) };
}

export async function uploadDatingPhoto(userId: string, file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > MAX_DATING_PHOTO_BYTES) throw new Error("Photos must be under 10 MB.");
  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
  const path = `${userId}/photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;

  const { error } = await supabase.storage
    .from("dating-photos")
    .upload(path, file, { contentType: file.type, upsert: true });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from("dating-photos").getPublicUrl(path);
  return data.publicUrl;
}

async function fetchBlockedIds(userId: string): Promise<Set<string>> {
  const { data } = await untypedDb
    .from("dating_blocks")
    .select("blocker_id, blocked_id")
    .or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`);
  const set = new Set<string>();
  for (const r of (data ?? []) as Array<{ blocker_id: string; blocked_id: string }>) {
    if (r.blocker_id === userId) set.add(r.blocked_id);
    if (r.blocked_id === userId) set.add(r.blocker_id);
  }
  return set;
}

export async function fetchDatingDiscovery(
  userId: string,
  filter: DatingCandidateFilter = {},
): Promise<DatingProfile[]> {
  const [profilesRes, swipesRes, blockedIds] = await Promise.all([
    untypedDb
      .from("dating_profiles")
      .select("*")
      .eq("paused", false)
      .neq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(60),
    untypedDb.from("dating_swipes").select("to_user_id").eq("from_user_id", userId),
    fetchBlockedIds(userId),
  ]);

  if (profilesRes.error || !profilesRes.data) return [];
  const swipedIds = new Set(
    ((swipesRes.data ?? []) as Array<{ to_user_id: string }>).map((r) => r.to_user_id),
  );

  return (profilesRes.data as Array<Record<string, unknown>>)
    .map(normalizeDatingProfile)
    .filter((p) => !swipedIds.has(p.user_id) && !blockedIds.has(p.user_id))
    .filter((p) => matchesDatingPreference(p, filter));
}

export async function recordDatingSwipe(
  toUserId: string,
  action: DatingAction,
  note?: string | null,
): Promise<{ ok: boolean; matched: boolean; matchId: string | null; error?: string }> {
  const { data, error } = await untypedDb.rpc("record_dating_swipe", {
    _to_user_id: toUserId,
    _action: action,
    _note: note?.trim() || null,
  });
  if (!error && data && typeof data === "object") {
    const res = data as {
      ok?: boolean;
      matched?: boolean;
      match_id?: string | null;
      error?: string;
    };
    if (res.ok === false) {
      return {
        ok: false,
        matched: false,
        matchId: null,
        error: res.error ?? "Couldn't save choice",
      };
    }
    return { ok: true, matched: Boolean(res.matched), matchId: res.match_id ?? null };
  }
  return {
    ok: false,
    matched: false,
    matchId: null,
    error: error?.message ?? "Couldn't save choice",
  };
}

export async function undoLastPass(fromUserId: string, targetUserId: string): Promise<void> {
  await untypedDb
    .from("dating_swipes")
    .delete()
    .eq("from_user_id", fromUserId)
    .eq("to_user_id", targetUserId)
    .eq("action", "pass");
}

export async function fetchLikesYou(userId: string): Promise<DatingLikeYouItem[]> {
  const [incomingRes, mySwipesRes, blockedIds] = await Promise.all([
    untypedDb
      .from("dating_swipes")
      .select("id, from_user_id, action, note, created_at")
      .eq("to_user_id", userId)
      .eq("action", "like")
      .order("created_at", { ascending: false }),
    untypedDb.from("dating_swipes").select("to_user_id").eq("from_user_id", userId),
    fetchBlockedIds(userId),
  ]);

  if (incomingRes.error || !incomingRes.data) return [];
  const alreadyActed = new Set(
    ((mySwipesRes.data ?? []) as Array<{ to_user_id: string }>).map((r) => r.to_user_id),
  );
  const incoming = (
    incomingRes.data as Array<{
      id: string;
      from_user_id: string;
      action: DatingAction;
      note: string | null;
      created_at: string;
    }>
  ).filter((r) => !alreadyActed.has(r.from_user_id) && !blockedIds.has(r.from_user_id));

  if (incoming.length === 0) return [];
  const fromIds = incoming.map((r) => r.from_user_id);
  const { data: profilesData } = await untypedDb
    .from("dating_profiles")
    .select("*")
    .in("user_id", fromIds)
    .eq("paused", false);

  const byId = new Map<string, DatingProfile>();
  for (const row of (profilesData ?? []) as Array<Record<string, unknown>>) {
    const p = normalizeDatingProfile(row);
    byId.set(p.user_id, p);
  }

  return incoming
    .map((r) => {
      const profile = byId.get(r.from_user_id);
      if (!profile) return null;
      return {
        swipe_id: r.id,
        note: r.note,
        action: r.action,
        created_at: r.created_at,
        profile,
      } satisfies DatingLikeYouItem;
    })
    .filter((x): x is DatingLikeYouItem => x !== null);
}

export async function fetchDatingMatches(userId: string): Promise<DatingMatchItem[]> {
  const [matchesRes, blockedIds] = await Promise.all([
    untypedDb
      .from("dating_matches")
      .select("id, user_a, user_b, created_at")
      .or(`user_a.eq.${userId},user_b.eq.${userId}`)
      .order("created_at", { ascending: false }),
    fetchBlockedIds(userId),
  ]);

  if (matchesRes.error || !matchesRes.data) return [];
  const rows = (
    matchesRes.data as Array<{ id: string; user_a: string; user_b: string; created_at: string }>
  ).filter((m) => {
    const peerId = m.user_a === userId ? m.user_b : m.user_a;
    return !blockedIds.has(peerId);
  });
  if (rows.length === 0) return [];

  const peerIds = rows.map((m) => (m.user_a === userId ? m.user_b : m.user_a));
  const { data: profilesData } = await untypedDb
    .from("dating_profiles")
    .select("*")
    .in("user_id", peerIds);

  const byId = new Map<string, DatingProfile>();
  for (const row of (profilesData ?? []) as Array<Record<string, unknown>>) {
    const p = normalizeDatingProfile(row);
    byId.set(p.user_id, p);
  }

  return rows
    .map((m) => {
      const peerId = m.user_a === userId ? m.user_b : m.user_a;
      const peer = byId.get(peerId);
      if (!peer) return null;
      return {
        match_id: m.id,
        created_at: m.created_at,
        peer,
      } satisfies DatingMatchItem;
    })
    .filter((x): x is DatingMatchItem => x !== null);
}

export async function fetchDatingMessages(matchId: string): Promise<DatingMessage[]> {
  const { data, error } = await untypedDb
    .from("dating_messages")
    .select("*")
    .eq("match_id", matchId)
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return data as DatingMessage[];
}

export async function sendDatingMessage(
  matchId: string,
  senderId: string,
  body: string,
): Promise<{ ok: boolean; message?: DatingMessage; error?: string }> {
  const clean = body.trim().slice(0, 1000);
  if (!clean) return { ok: false, error: "Write a message first." };
  const { data, error } = await untypedDb
    .from("dating_messages")
    .insert({ match_id: matchId, sender_id: senderId, body: clean })
    .select("*")
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, message: data as DatingMessage };
}

export async function unmatchDatingMatch(matchId: string): Promise<void> {
  await untypedDb.from("dating_matches").delete().eq("id", matchId);
}

export async function blockInDating(blockerId: string, blockedId: string): Promise<void> {
  await untypedDb
    .from("dating_blocks")
    .upsert(
      { blocker_id: blockerId, blocked_id: blockedId },
      { onConflict: "blocker_id,blocked_id" },
    );
  const low = blockerId < blockedId ? blockerId : blockedId;
  const high = blockerId < blockedId ? blockedId : blockerId;
  await untypedDb.from("dating_matches").delete().eq("user_a", low).eq("user_b", high);
}

export async function fetchMySecretCrushes(
  userId: string,
): Promise<
  Array<{ id: string; handle: string; display_name: string | null; avatar_url: string | null }>
> {
  const { data } = await untypedDb
    .from("dating_swipes")
    .select("to_user_id")
    .eq("from_user_id", userId)
    .eq("action", "secret_crush");
  const ids = ((data ?? []) as Array<{ to_user_id: string }>).map((r) => r.to_user_id);
  if (ids.length === 0) return [];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, handle, display_name, avatar_url")
    .in("id", ids);
  return (profiles ?? []) as Array<{
    id: string;
    handle: string;
    display_name: string | null;
    avatar_url: string | null;
  }>;
}

export async function removeSecretCrush(userId: string, targetUserId: string): Promise<void> {
  await untypedDb
    .from("dating_swipes")
    .delete()
    .eq("from_user_id", userId)
    .eq("to_user_id", targetUserId)
    .eq("action", "secret_crush");
}
