import type { SupabaseClient, Session, User } from "@supabase/supabase-js";
import type { User as FirebaseUser } from "firebase/auth";
import type { Firestore, QueryConstraint } from "firebase/firestore";
import type { Database } from "./types";
import {
  buildFirestoreErrorInfo,
  ensureFirebaseAuth,
  ensureFirebaseDb,
  getFirebaseAuth,
  markFirebaseSessionActive,
  OperationType,
} from "@/lib/firebase";

type DbError = {
  message: string;
  code?: string;
  details?: string;
  status?: number;
};

type QueryResult<T = unknown> = {
  data: T;
  error: DbError | null;
  count?: number | null;
};

type FilterOp =
  | { type: "eq"; col: string; val: unknown }
  | { type: "neq"; col: string; val: unknown }
  | { type: "gt"; col: string; val: unknown }
  | { type: "gte"; col: string; val: unknown }
  | { type: "lt"; col: string; val: unknown }
  | { type: "lte"; col: string; val: unknown }
  | { type: "like"; col: string; val: string }
  | { type: "ilike"; col: string; val: string }
  | { type: "is"; col: string; val: unknown }
  | { type: "in"; col: string; vals: unknown[] }
  | { type: "contains"; col: string; val: unknown }
  | { type: "not"; col: string; op: string; val: unknown }
  | { type: "or"; expr: string };

type OrderSpec = { col: string; ascending: boolean };

const PUBLIC_APP_RECORD_TABLES = new Set([
  "story_highlights",
  "story_highlight_items",
  "story_views",
  "creator_member_posts",
  "creator_memberships",
  "creator_subscription_settings",
  "marketplace_items",
  "dating_profiles",
  "live_room_state",
  "live_gifts",
  "live_mods",
  "live_mutes",
  "live_join_requests",
  "live_guests",
  "stage_state",
  "stage_performers",
  "profile_customization",
  "profile_backgrounds",
  "bot_accounts",
  "beta_features",
  "app_status",
  "christmas_live_event",
  "tiktok_imports",
  "tiktok_publishes",
  "tiktok_sources",
  "pexels_sources",
]);

function mapFirebaseUser(fb: FirebaseUser): User {
  const providerId = fb.providerData?.[0]?.providerId || (fb.phoneNumber ? "phone" : "google");
  return {
    id: fb.uid,
    aud: "authenticated",
    role: "authenticated",
    email: fb.email ?? undefined,
    phone: fb.phoneNumber ?? undefined,
    email_confirmed_at: fb.emailVerified ? new Date().toISOString() : undefined,
    created_at: fb.metadata.creationTime
      ? new Date(fb.metadata.creationTime).toISOString()
      : new Date().toISOString(),
    app_metadata: { provider: providerId, providers: [providerId] },
    user_metadata: {
      full_name: fb.displayName ?? undefined,
      name: fb.displayName ?? undefined,
      avatar_url: fb.photoURL ?? undefined,
      phone_number: fb.phoneNumber ?? undefined,
    },
  } as User;
}

async function buildFirebaseSession(fb: FirebaseUser | null): Promise<Session | null> {
  if (!fb) return null;
  let token = "";
  try {
    token = await fb.getIdToken();
  } catch {
    token = "";
  }
  const user = mapFirebaseUser(fb);
  return {
    access_token: token,
    refresh_token: fb.refreshToken || "",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
    user,
  };
}

function makeDocId(rawId?: unknown): string {
  if (typeof rawId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(rawId)) {
    return rawId;
  }
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function hashId(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

function clampStr(v: unknown, maxLen: number, fallback = ""): string {
  if (typeof v !== "string") {
    if (v === null || v === undefined) return fallback;
    return String(v).slice(0, maxLen);
  }
  return v.length > maxLen ? v.slice(0, maxLen) : v;
}

function normHandle(raw: unknown, fallback = "user"): string {
  const s = typeof raw === "string" ? raw.trim().replace(/^@/, "").toLowerCase() : "";
  const cleaned = s.replace(/[^a-z0-9._]/g, "").slice(0, 40);
  return cleaned || fallback;
}

function nonNegInt(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

function nowIso(): string {
  return new Date().toISOString();
}

function toDbError(err: unknown, op: OperationType, path: string | null): DbError {
  const info = buildFirestoreErrorInfo(err, op, path);
  const code =
    err && typeof err === "object" && "code" in err && typeof err.code === "string"
      ? err.code
      : undefined;
  return {
    message: info.error,
    ...(code ? { code: code === "permission-denied" ? "42501" : code } : {}),
    details: JSON.stringify(info),
  };
}

// ---------------------------------------------------------------------------
// Local + Cross-Tab Realtime Event Bus (BroadcastChannel + listeners)
// ---------------------------------------------------------------------------
type RealtimeHandler = {
  event: string;
  filter?: Record<string, unknown>;
  cb: (payload: unknown) => void;
};

const activeChannels = new Map<
  string,
  { handlers: RealtimeHandler[]; presenceState: Record<string, unknown[]> }
>();
let rtBroadcast: BroadcastChannel | null = null;

function getRealtimeBroadcast(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!rtBroadcast) {
    rtBroadcast = new BroadcastChannel("coolerup:realtime:v1");
    rtBroadcast.onmessage = (e) => {
      const msg = e.data as {
        kind?: string;
        channel?: string;
        event?: string;
        payload?: unknown;
        table?: string;
        eventType?: string;
        new?: unknown;
        old?: unknown;
      } | null;
      if (!msg) return;
      if (msg.kind === "broadcast" && msg.channel && msg.event) {
        const ch = activeChannels.get(msg.channel);
        ch?.handlers.forEach((h) => {
          if (h.event === "broadcast") h.cb({ event: msg.event, payload: msg.payload });
        });
      } else if (msg.kind === "db_change" && msg.table && msg.eventType) {
        dispatchLocalDbChange(
          msg.table,
          msg.eventType as "INSERT" | "UPDATE" | "DELETE",
          msg.new,
          msg.old,
          false,
        );
      }
    };
  }
  return rtBroadcast;
}

function dispatchLocalDbChange(
  table: string,
  eventType: "INSERT" | "UPDATE" | "DELETE",
  newRow: unknown,
  oldRow: unknown,
  broadcastCrossTab = true,
): void {
  for (const ch of activeChannels.values()) {
    for (const h of ch.handlers) {
      if (h.event !== "postgres_changes") continue;
      const f = h.filter ?? {};
      if (f["table"] && f["table"] !== table) continue;
      if (f["event"] && f["event"] !== "*" && f["event"] !== eventType) continue;
      h.cb({ eventType, table, schema: "public", new: newRow ?? {}, old: oldRow ?? {} });
    }
  }
  if (broadcastCrossTab) {
    try {
      getRealtimeBroadcast()?.postMessage({
        kind: "db_change",
        table,
        eventType,
        new: newRow,
        old: oldRow,
      });
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Schema Normalizers (Client Table Rows <-> Hardened Firestore Collections)
// ---------------------------------------------------------------------------
function resolveTargetCol(table: string): string {
  if (
    table === "likes" ||
    table === "full_video_likes" ||
    table === "comment_likes" ||
    table === "full_video_comment_likes" ||
    table === "story_likes" ||
    table === "group_post_likes"
  ) {
    return "likes";
  }
  if (table === "comments" || table === "full_video_comments" || table === "group_post_comments") {
    return "comments";
  }
  if (
    table === "saved_videos" ||
    table === "saved_full_videos" ||
    table === "saved_sounds" ||
    table === "browser_bookmarks" ||
    table === "browser_history" ||
    table === "search_history"
  ) {
    return "saved_items";
  }
  if (
    table === "profiles" ||
    table === "videos" ||
    table === "full_videos" ||
    table === "reposts" ||
    table === "follows" ||
    table === "follow_requests" ||
    table === "notifications" ||
    table === "direct_messages" ||
    table === "sounds" ||
    table === "gifs" ||
    table === "stories" ||
    table === "groups" ||
    table === "group_members" ||
    table === "group_posts" ||
    table === "blocked_users" ||
    table === "reports" ||
    table === "push_subscriptions" ||
    table === "user_presence" ||
    table === "watch_history" ||
    table === "watch_history_settings"
  ) {
    return table;
  }
  return "app_records";
}

function serializeForFirestore(
  table: string,
  row: Record<string, unknown>,
  uid: string,
  forcedDocId?: string,
): { col: string; docId: string; data: Record<string, unknown> } {
  const col = resolveTargetCol(table);
  const ts = clampStr(row["created_at"], 64) || nowIso();
  const updated = clampStr(row["updated_at"], 64) || nowIso();

  if (col === "profiles") {
    const profileId = makeDocId(row["id"] ?? uid);
    const handle = normHandle(row["handle"] ?? row["username"], `user${uid.slice(0, 4)}`);
    const tierRaw = String(row["verified_tier"] ?? "");
    const tier = ["verified", "creator", "vip"].includes(tierRaw) ? tierRaw : "";
    return {
      col,
      docId: profileId,
      data: {
        uid,
        id: profileId,
        handle,
        display_name: clampStr(row["display_name"], 80),
        bio: clampStr(row["bio"], 500),
        avatar_url: clampStr(row["avatar_url"], 1500),
        cover_url: clampStr(row["cover_url"], 1500),
        cover_hidden: Boolean(row["cover_hidden"]),
        cover_deleted_at: clampStr(row["cover_deleted_at"], 64),
        links_json: clampStr(
          typeof row["links_json"] === "string"
            ? row["links_json"]
            : row["links"]
              ? JSON.stringify(row["links"])
              : "",
          4000,
        ),
        show_liked: row["show_liked"] !== false,
        is_private: Boolean(row["is_private"]),
        allow_messages_from_everyone: row["allow_messages_from_everyone"] !== false,
        onboarding_complete: Boolean(row["onboarding_complete"]),
        is_public: row["is_public"] !== false,
        profile_visibility_json: clampStr(
          typeof row["profile_visibility_json"] === "string"
            ? row["profile_visibility_json"]
            : row["profile_visibility"]
              ? JSON.stringify(row["profile_visibility"])
              : "",
          2000,
        ),
        username: normHandle(row["username"] ?? handle, handle),
        followers_count: nonNegInt(row["followers_count"], 0),
        following_count: nonNegInt(row["following_count"], 0),
        verified_tier: tier,
        created_at: ts,
        updated_at: updated,
      },
    };
  }

  if (col === "videos") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    const ageRaw = String(row["kid_age_group"] ?? "all");
    const kidAgeGroup = ["all", "younger", "older", "tween"].includes(ageRaw) ? ageRaw : "all";
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: normHandle(row["username"], "creator"),
        caption: clampStr(row["caption"], 2000),
        video_url: clampStr(row["video_url"] || row["source_url"], 1500) || "/placeholder",
        thumbnail_url: clampStr(row["thumbnail_url"], 1500),
        sound_id: clampStr(row["sound_id"], 128),
        sound_name: clampStr(row["sound_name"], 200),
        views_count: nonNegInt(row["views_count"], 0),
        likes_count: nonNegInt(row["likes_count"], 0),
        comments_count: nonNegInt(row["comments_count"], 0),
        shares_count: nonNegInt(row["shares_count"], 0),
        reposts_count: nonNegInt(row["reposts_count"], 0),
        is_mature: Boolean(row["is_mature"]),
        is_paid: Boolean(row["is_paid"]),
        price_cents: nonNegInt(row["price_cents"], 0),
        is_tiktok: Boolean(row["is_tiktok"]),
        is_private: Boolean(row["is_private"]),
        kid_safe: Boolean(row["kid_safe"]),
        kid_age_group: kidAgeGroup,
        has_external_watermark: Boolean(row["has_external_watermark"]),
        source_provider: clampStr(row["source_provider"] || row["original_source"], 64),
        source_url: clampStr(row["source_url"], 1500),
        tiktok_id: clampStr(row["tiktok_id"], 128),
        hidden: Boolean(row["hidden"]),
        created_at: ts,
        updated_at: updated,
      },
    };
  }

  if (col === "full_videos") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    const isYt =
      row["source"] === "youtube" || row["is_youtube"] === true || Boolean(row["youtube_id"]);
    const source = isYt ? "youtube" : "upload";
    const ytUrl = clampStr(row["youtube_url"] || (isYt ? row["video_url"] : ""), 1500);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: normHandle(row["username"], "creator"),
        title: clampStr(row["title"], 300) || "Untitled video",
        description: clampStr(row["description"], 4000),
        video_url: clampStr(row["video_url"] || ytUrl, 1500),
        thumbnail_url: clampStr(row["thumbnail_url"], 1500),
        duration_seconds: nonNegInt(row["duration_seconds"] ?? row["duration"], 0),
        views_count: nonNegInt(row["views_count"], 0),
        likes_count: nonNegInt(row["likes_count"], 0),
        comments_count: nonNegInt(row["comments_count"], 0),
        is_mature: Boolean(row["is_mature"]),
        is_paid: Boolean(row["is_paid"]),
        price_cents: nonNegInt(row["price_cents"], 0),
        is_private: Boolean(row["is_private"]),
        source,
        youtube_url: ytUrl,
        youtube_id: clampStr(row["youtube_id"], 64),
        ad_video_url: clampStr(row["ad_video_url"], 1500),
        hidden: Boolean(row["hidden"]),
        created_at: ts,
        updated_at: updated,
      },
    };
  }

  if (col === "likes") {
    const targetType =
      table === "full_video_likes"
        ? "full_video"
        : table === "comment_likes"
          ? "comment"
          : table === "full_video_comment_likes"
            ? "full_video_comment"
            : table === "story_likes"
              ? "story"
              : table === "group_post_likes"
                ? "group_post"
                : String(row["target_type"] ?? "video");
    const targetId = clampStr(
      row["video_id"] ??
        row["full_video_id"] ??
        row["comment_id"] ??
        row["story_id"] ??
        row["post_id"] ??
        row["target_id"],
      180,
    );
    const deterministic = `lk_${uid.slice(0, 20)}_${hashId(`${targetType}|${targetId}`)}`;
    const id = forcedDocId ?? (row["id"] ? makeDocId(row["id"]) : deterministic);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        target_type: targetType,
        target_id: targetId || id,
        owner_username: normHandle(row["owner_username"] ?? row["username"], ""),
        is_public: row["is_public"] !== false,
        created_at: ts,
      },
    };
  }

  if (col === "comments") {
    const targetType =
      table === "full_video_comments"
        ? "full_video"
        : table === "group_post_comments"
          ? "group_post"
          : String(row["target_type"] ?? "video");
    const targetId = clampStr(
      row["video_id"] ?? row["full_video_id"] ?? row["post_id"] ?? row["target_id"],
      180,
    );
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: normHandle(row["username"], "user"),
        target_type: targetType,
        target_id: targetId || id,
        parent_id: clampStr(row["parent_id"], 128),
        body: clampStr(row["body"] ?? row["content"] ?? row["text"], 2000) || " ",
        likes_count: nonNegInt(row["likes_count"], 0),
        is_public: row["is_public"] !== false,
        created_at: ts,
      },
    };
  }

  if (col === "reposts") {
    const videoId = clampStr(row["video_id"], 180);
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `rp_${uid.slice(0, 20)}_${hashId(videoId)}`);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: normHandle(row["username"], "user"),
        video_id: videoId || id,
        caption: clampStr(row["caption"], 500),
        is_public: true,
        created_at: ts,
      },
    };
  }

  if (col === "follows") {
    const followerUsername = normHandle(row["follower_username"], "user");
    const followingUsername = normHandle(row["following_username"], "creator");
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `fl_${uid.slice(0, 20)}_${hashId(followingUsername)}`);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        follower_id: uid,
        follower_username: followerUsername,
        following_id: clampStr(row["following_id"], 128),
        following_username: followingUsername,
        is_public: true,
        created_at: ts,
      },
    };
  }

  if (col === "follow_requests") {
    const requesterUsername = normHandle(row["requester_username"], "user");
    const targetUsername = normHandle(row["target_username"], "creator");
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `fr_${uid.slice(0, 20)}_${hashId(targetUsername)}`);
    const statusRaw = String(row["status"] ?? "pending");
    const status = ["pending", "accepted", "declined"].includes(statusRaw) ? statusRaw : "pending";
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        requester_id: uid,
        requester_username: requesterUsername,
        target_id: clampStr(row["target_id"], 128),
        target_username: targetUsername,
        status,
        created_at: ts,
      },
    };
  }

  if (col === "notifications") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        actor_user_id: uid,
        actor_username: clampStr(row["actor_username"] ?? row["from_username"], 40),
        target_user_id: makeDocId(row["target_user_id"] ?? row["user_id"] ?? uid),
        target_username: clampStr(row["target_username"], 40),
        type: clampStr(row["type"] ?? "activity", 40),
        text: clampStr(row["text"] ?? row["message"], 500),
        video_id: clampStr(row["video_id"], 180),
        is_read: Boolean(row["is_read"] ?? row["read"]),
        created_at: ts,
      },
    };
  }

  if (col === "direct_messages") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        from_id: uid,
        to_id: makeDocId(row["to_id"] ?? uid),
        from_username: clampStr(row["from_username"], 40),
        to_username: clampStr(row["to_username"], 40),
        body: clampStr(row["body"] ?? row["text"] ?? row["message"], 4000),
        media_url: clampStr(row["media_url"], 1500),
        media_type: clampStr(row["media_type"], 64),
        view_once: Boolean(row["view_once"]),
        opened_at: clampStr(row["opened_at"], 64),
        is_read: Boolean(row["is_read"] ?? row["read"]),
        created_at: ts,
      },
    };
  }

  if (col === "saved_items") {
    const kind = table;
    const itemId = clampStr(
      row["video_id"] ??
        row["full_video_id"] ??
        row["sound_id"] ??
        row["url"] ??
        row["query"] ??
        row["item_id"],
      256,
    );
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `sv_${uid.slice(0, 16)}_${hashId(`${kind}|${itemId}`)}`);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        kind,
        item_id: itemId || id,
        payload_json: clampStr(JSON.stringify(row), 8000),
        created_at: ts,
      },
    };
  }

  if (col === "sounds") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    const sourceRaw = String(row["source"] ?? "own");
    const source = ["own", "youtube", "uploaded"].includes(sourceRaw) ? sourceRaw : "own";
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        title: clampStr(row["title"], 200) || "Original sound",
        audio_url: clampStr(row["audio_url"], 1500),
        creator_username: clampStr(row["creator_username"], 40),
        cover_url: clampStr(row["cover_url"], 1500),
        youtube_url: clampStr(row["youtube_url"], 1500),
        source,
        original_video_id: clampStr(row["original_video_id"], 128),
        uses_count: nonNegInt(row["uses_count"], 0),
        plays_count: nonNegInt(row["plays_count"], 0),
        is_public: row["is_public"] !== false,
        created_at: ts,
      },
    };
  }

  if (col === "gifs") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: clampStr(row["username"], 40),
        title: clampStr(row["title"], 200),
        url: clampStr(row["url"], 1500) || "/placeholder",
        tags_json: clampStr(
          Array.isArray(row["tags"])
            ? JSON.stringify(row["tags"])
            : ((row["tags_json"] as string) ?? "[]"),
          2000,
        ),
        uses_count: nonNegInt(row["uses_count"], 0),
        is_private: Boolean(row["is_private"]),
        hidden: Boolean(row["hidden"]),
        created_at: ts,
      },
    };
  }

  if (col === "stories") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    const mediaType = row["media_type"] === "video" ? "video" : "image";
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        user_id: uid,
        username: normHandle(row["username"], "user"),
        media_url: clampStr(row["media_url"], 1500) || "/placeholder",
        media_type: mediaType,
        caption: clampStr(row["caption"], 500),
        is_public: row["is_public"] !== false,
        expires_at:
          clampStr(row["expires_at"], 64) ||
          new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        created_at: ts,
      },
    };
  }

  if (col === "groups") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        name: clampStr(row["name"], 120) || "Group",
        description: clampStr(row["description"], 1000),
        avatar_url: clampStr(row["avatar_url"], 1500),
        is_private: Boolean(row["is_private"]),
        members_count: nonNegInt(row["members_count"], 1),
        is_public: row["is_public"] !== false,
        created_at: ts,
      },
    };
  }

  if (col === "group_members") {
    const groupId = makeDocId(row["group_id"]);
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `gm_${uid.slice(0, 16)}_${hashId(groupId)}`);
    const roleRaw = String(row["role"] ?? "member");
    const role = ["owner", "admin", "member"].includes(roleRaw) ? roleRaw : "member";
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        group_id: groupId,
        user_id: uid,
        role,
        is_public: true,
        created_at: ts,
      },
    };
  }

  if (col === "group_posts") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        group_id: makeDocId(row["group_id"]),
        user_id: uid,
        username: normHandle(row["username"], "user"),
        body: clampStr(row["body"] ?? row["caption"], 4000),
        media_url: clampStr(row["media_url"], 1500),
        likes_count: nonNegInt(row["likes_count"], 0),
        comments_count: nonNegInt(row["comments_count"], 0),
        is_public: true,
        created_at: ts,
      },
    };
  }

  if (col === "blocked_users") {
    const blockedUsername = normHandle(row["blocked_username"], "blocked");
    const id =
      forcedDocId ??
      (row["id"] ? makeDocId(row["id"]) : `bl_${uid.slice(0, 16)}_${hashId(blockedUsername)}`);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        blocker_id: uid,
        blocked_username: blockedUsername,
        created_at: ts,
      },
    };
  }

  if (col === "reports") {
    const id = forcedDocId ?? makeDocId(row["id"]);
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        reporter_id: uid,
        reported_username: clampStr(row["reported_username"], 40),
        target_type: clampStr(row["target_type"], 40),
        target_id: clampStr(row["target_id"] ?? row["video_id"] ?? row["comment_id"], 180),
        reason: clampStr(row["reason"], 300) || "Reported content",
        details: clampStr(row["details"], 2000),
        status: "open",
        created_at: ts,
      },
    };
  }

  if (col === "push_subscriptions") {
    const endpoint = clampStr(row["endpoint"], 1500);
    const id = forcedDocId ?? `ps_${uid.slice(0, 16)}_${hashId(endpoint)}`;
    return {
      col,
      docId: id,
      data: {
        uid,
        id,
        endpoint,
        p256dh: clampStr(row["p256dh"], 512),
        auth: clampStr(row["auth"], 512),
        created_at: ts,
      },
    };
  }

  // Fallback structured bucket: `app_records`
  const deterministicRecordId =
    table === "user_settings" || table === "user_coins" || table === "parent_controls"
      ? uid
      : table === "user_subscriptions"
        ? `${uid}_${makeDocId(row["plan_id"] || "default")}`
        : undefined;
  const rowId = makeDocId(row["id"] ?? row["row_id"] ?? deterministicRecordId);
  const id = forcedDocId ?? `ar_${table.slice(0, 20)}_${hashId(`${uid}|${rowId}`)}`;
  const targetUid = clampStr(row["target_user_id"] ?? row["to_id"] ?? row["creator_id"], 128);
  const isPublic = PUBLIC_APP_RECORD_TABLES.has(table) && row["is_private"] !== true;
  const fullPayload = {
    ...row,
    id: row["id"] ?? rowId,
    user_id: row["user_id"] ?? uid,
    created_at: ts,
    updated_at: updated,
  };
  return {
    col: "app_records",
    docId: id,
    data: {
      uid,
      id,
      table_name: table.slice(0, 64),
      row_id: rowId.slice(0, 128),
      target_uid: targetUid,
      is_public: isPublic,
      payload_json: clampStr(JSON.stringify(fullPayload), 32768),
      created_at: ts,
      updated_at: updated,
    },
  };
}

function hydrateFromFirestore(
  table: string,
  col: string,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  if (col === "app_records") {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(String(raw["payload_json"] ?? "{}")) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return {
      ...parsed,
      id: parsed["id"] ?? raw["row_id"] ?? raw["id"],
      user_id: parsed["user_id"] ?? raw["uid"],
      created_at: parsed["created_at"] ?? raw["created_at"],
      updated_at: parsed["updated_at"] ?? raw["updated_at"],
    };
  }

  if (col === "profiles") {
    let links: Record<string, string> | null = null;
    try {
      const s = String(raw["links_json"] ?? "");
      if (s) links = JSON.parse(s) as Record<string, string>;
    } catch {
      links = null;
    }
    let profileVisibility: unknown = null;
    try {
      const s = String(raw["profile_visibility_json"] ?? "");
      if (s) profileVisibility = JSON.parse(s);
    } catch {
      profileVisibility = null;
    }
    return {
      ...raw,
      links,
      profile_visibility: profileVisibility,
    };
  }

  if (col === "videos") {
    const vurl = String(raw["video_url"] ?? "");
    return {
      ...raw,
      reposts: nonNegInt(raw["reposts_count"], 0),
      video_8k_url: vurl,
      video_4k_url: vurl,
      video_1080_url: vurl,
      video_720_url: vurl,
      video_480_url: vurl,
      video_360_url: vurl,
      quality: "auto",
      original_source: raw["source_provider"] || "coolerup",
    };
  }

  if (col === "full_videos") {
    const vurl = raw["video_url"] ? String(raw["video_url"]) : null;
    return {
      ...raw,
      ...(vurl ? { video_8k_url: vurl, video_4k_url: vurl } : {}),
      is_youtube: raw["source"] === "youtube" || Boolean(raw["youtube_id"]),
      duration: nonNegInt(raw["duration_seconds"], 0),
      status: "ready",
      category: "All",
      original_source: raw["source"] === "youtube" ? "youtube" : "coolerup",
    };
  }

  if (col === "likes") {
    const tid = String(raw["target_id"] ?? "");
    return {
      ...raw,
      ...(table === "likes" ? { video_id: tid } : {}),
      ...(table === "full_video_likes" ? { full_video_id: tid, video_id: tid } : {}),
      ...(table === "comment_likes" || table === "full_video_comment_likes"
        ? { comment_id: tid }
        : {}),
      ...(table === "story_likes" ? { story_id: tid } : {}),
      ...(table === "group_post_likes" ? { post_id: tid } : {}),
    };
  }

  if (col === "comments") {
    const tid = String(raw["target_id"] ?? "");
    return {
      ...raw,
      content: raw["body"],
      text: raw["body"],
      ...(table === "comments" ? { video_id: tid } : {}),
      ...(table === "full_video_comments" ? { full_video_id: tid, video_id: tid } : {}),
      ...(table === "group_post_comments" ? { post_id: tid } : {}),
    };
  }

  if (col === "saved_items") {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(String(raw["payload_json"] ?? "{}")) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return {
      ...parsed,
      id: raw["id"],
      user_id: raw["uid"],
      created_at: raw["created_at"],
    };
  }

  if (col === "gifs") {
    let tags: string[] = [];
    try {
      tags = JSON.parse(String(raw["tags_json"] ?? "[]")) as string[];
    } catch {
      tags = [];
    }
    return { ...raw, tags };
  }

  if (col === "notifications") {
    return {
      ...raw,
      user_id: raw["target_user_id"],
      read: raw["is_read"],
    };
  }

  if (col === "direct_messages") {
    return {
      ...raw,
      read: raw["is_read"],
      text: raw["body"],
    };
  }

  return raw;
}

// ---------------------------------------------------------------------------
// In-Memory Filter & Sort Evaluator
// ---------------------------------------------------------------------------
function getNestedOrFlat(row: Record<string, unknown>, col: string): unknown {
  return row[col];
}

function matchSingleFilter(row: Record<string, unknown>, f: FilterOp): boolean {
  switch (f.type) {
    case "eq":
      return getNestedOrFlat(row, f.col) === f.val;
    case "neq":
      return getNestedOrFlat(row, f.col) !== f.val;
    case "gt": {
      const v = getNestedOrFlat(row, f.col);
      return v !== null && v !== undefined && (v as number | string) > (f.val as number | string);
    }
    case "gte": {
      const v = getNestedOrFlat(row, f.col);
      return v !== null && v !== undefined && (v as number | string) >= (f.val as number | string);
    }
    case "lt": {
      const v = getNestedOrFlat(row, f.col);
      return v !== null && v !== undefined && (v as number | string) < (f.val as number | string);
    }
    case "lte": {
      const v = getNestedOrFlat(row, f.col);
      return v !== null && v !== undefined && (v as number | string) <= (f.val as number | string);
    }
    case "like":
    case "ilike": {
      const v = String(getNestedOrFlat(row, f.col) ?? "");
      const esc = f.val
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/%/g, ".*")
        .replace(/_/g, ".");
      const re = new RegExp(`^${esc}$`, f.type === "ilike" ? "i" : "");
      return re.test(v);
    }
    case "is": {
      const v = getNestedOrFlat(row, f.col);
      if (f.val === null) return v === null || v === undefined;
      return v === f.val;
    }
    case "in":
      return f.vals.includes(getNestedOrFlat(row, f.col));
    case "contains": {
      const v = getNestedOrFlat(row, f.col);
      if (Array.isArray(v) && Array.isArray(f.val)) {
        return f.val.every((x) => v.includes(x));
      }
      if (v && typeof v === "object" && f.val && typeof f.val === "object") {
        return Object.entries(f.val as Record<string, unknown>).every(
          ([k, val]) => (v as Record<string, unknown>)[k] === val,
        );
      }
      return false;
    }
    case "not": {
      const v = getNestedOrFlat(row, f.col);
      if (f.op === "is" && f.val === null) return v !== null && v !== undefined;
      if (f.op === "eq") return v !== f.val;
      if (f.op === "in" && Array.isArray(f.val)) return !f.val.includes(v);
      return true;
    }
    case "or":
      return matchOrExpression(row, f.expr);
  }
}

function parseScalar(raw: string): unknown {
  if (raw === "null") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of expr) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function matchOrPart(row: Record<string, unknown>, part: string): boolean {
  if (part.startsWith("and(") && part.endsWith(")")) {
    const inner = part.slice(4, -1);
    return splitTopLevelCommas(inner).every((sub) => matchOrPart(row, sub));
  }
  const m = /^([a-zA-Z0-9_]+)\.(eq|neq|ilike|like|is|gt|gte|lt|lte)\.(.+)$/.exec(part);
  if (!m) return true;
  const [, col, op, rawVal] = m;
  if (!col || !op || rawVal === undefined) return true;
  const val = parseScalar(rawVal);
  if (op === "ilike" || op === "like") {
    return matchSingleFilter(row, { type: op, col, val: rawVal });
  }
  return matchSingleFilter(row, {
    type: op as "eq" | "neq" | "is" | "gt" | "gte" | "lt" | "lte",
    col,
    val,
  });
}

function matchOrExpression(row: Record<string, unknown>, expr: string): boolean {
  const parts = splitTopLevelCommas(expr);
  if (parts.length === 0) return true;
  return parts.some((p) => matchOrPart(row, p));
}

// ---------------------------------------------------------------------------
// Firestore Query Execution Helpers
// ---------------------------------------------------------------------------
async function fetchRowsFromFirestore(
  db: Firestore,
  table: string,
  filters: FilterOp[],
  currentUid: string | null,
): Promise<Record<string, unknown>[]> {
  const col = resolveTargetCol(table);
  const { collection, doc, getDoc, getDocs, query, where } = await import("firebase/firestore");

  const attachDocId = (row: Record<string, unknown>, docId: string) => {
    Object.defineProperty(row, "__fsDocId", {
      value: docId,
      enumerable: false,
      configurable: true,
    });
    return row;
  };

  // Direct ID lookup fast path (`allow get` allows single doc reads cleanly)
  const idFilter = filters.find(
    (f): f is Extract<FilterOp, { type: "eq" }> => f.type === "eq" && f.col === "id",
  );
  if (idFilter && typeof idFilter.val === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(idFilter.val)) {
    const snap = await getDoc(doc(db, col, idFilter.val));
    if (!snap.exists()) return [];
    const hydrated = attachDocId(
      hydrateFromFirestore(table, col, { id: snap.id, ...snap.data() }),
      snap.id,
    );
    return [hydrated];
  }

  const dedup = new Map<string, Record<string, unknown>>();
  const runQ = async (constraints: QueryConstraint[]) => {
    const snap = await getDocs(query(collection(db, col), ...constraints));
    snap.forEach((d) => {
      const hydrated = attachDocId(
        hydrateFromFirestore(table, col, { id: d.id, ...d.data() }),
        d.id,
      );
      dedup.set(d.id, hydrated);
    });
  };

  if (col === "saved_items") {
    if (!currentUid) return [];
    await runQ([where("uid", "==", currentUid), where("kind", "==", table)]);
    return Array.from(dedup.values());
  }

  if (
    col === "blocked_users" ||
    col === "reports" ||
    col === "push_subscriptions" ||
    col === "watch_history" ||
    col === "watch_history_settings"
  ) {
    if (!currentUid) return [];
    await runQ([where("uid", "==", currentUid)]);
    return Array.from(dedup.values());
  }

  if (col === "notifications") {
    if (!currentUid) return [];
    await Promise.all([
      runQ([where("target_user_id", "==", currentUid)]),
      runQ([where("uid", "==", currentUid)]).catch(() => undefined),
    ]);
    return Array.from(dedup.values());
  }

  if (col === "direct_messages") {
    if (!currentUid) return [];
    await Promise.all([
      runQ([where("from_id", "==", currentUid)]),
      runQ([where("to_id", "==", currentUid)]),
    ]);
    return Array.from(dedup.values());
  }

  if (col === "follow_requests") {
    if (!currentUid) return [];
    await Promise.all([
      runQ([where("uid", "==", currentUid)]),
      runQ([where("target_id", "==", currentUid)]),
    ]);
    return Array.from(dedup.values());
  }

  if (col === "videos" || col === "full_videos" || col === "gifs") {
    const ownerFilter = filters.find(
      (f): f is Extract<FilterOp, { type: "eq" }> =>
        f.type === "eq" && (f.col === "user_id" || f.col === "uid"),
    );
    const wantsPrivate = filters.some(
      (f) => f.type === "eq" && f.col === "is_private" && f.val === true,
    );
    if (currentUid && ((ownerFilter && ownerFilter.val === currentUid) || wantsPrivate)) {
      await runQ([where("uid", "==", currentUid)]);
    } else {
      await runQ([where("is_private", "==", false), where("hidden", "==", false)]);
      if (currentUid && !ownerFilter) {
        await runQ([where("uid", "==", currentUid)]).catch(() => undefined);
      }
    }
    return Array.from(dedup.values());
  }

  if (col === "profiles") {
    await runQ([where("is_public", "==", true)]);
    if (currentUid) {
      const ownSnap = await getDoc(doc(db, "profiles", currentUid)).catch(() => null);
      if (ownSnap?.exists()) {
        dedup.set(
          ownSnap.id,
          attachDocId(
            hydrateFromFirestore("profiles", "profiles", { id: ownSnap.id, ...ownSnap.data() }),
            ownSnap.id,
          ),
        );
      }
    }
    return Array.from(dedup.values());
  }

  if (col === "app_records") {
    const isPublicTable = PUBLIC_APP_RECORD_TABLES.has(table);
    if (isPublicTable) {
      await runQ([where("table_name", "==", table), where("is_public", "==", true)]);
    }
    if (currentUid) {
      await Promise.all([
        runQ([where("table_name", "==", table), where("uid", "==", currentUid)]),
        runQ([where("table_name", "==", table), where("target_uid", "==", currentUid)]).catch(
          () => undefined,
        ),
      ]);
    }
    return Array.from(dedup.values());
  }

  // `likes`, `comments`, `reposts`, `follows`, `sounds`, `stories`, `groups`, `group_members`, `group_posts`, `user_presence`
  if (col === "user_presence") {
    await runQ([where("showOnline", "==", true)]);
    return Array.from(dedup.values());
  }

  if (col === "likes") {
    const targetType =
      table === "full_video_likes"
        ? "full_video"
        : table === "comment_likes"
          ? "comment"
          : table === "full_video_comment_likes"
            ? "full_video_comment"
            : table === "story_likes"
              ? "story"
              : table === "group_post_likes"
                ? "group_post"
                : "video";
    await runQ([where("is_public", "==", true), where("target_type", "==", targetType)]);
    return Array.from(dedup.values());
  }

  if (col === "comments") {
    const targetType =
      table === "full_video_comments"
        ? "full_video"
        : table === "group_post_comments"
          ? "group_post"
          : "video";
    await runQ([where("is_public", "==", true), where("target_type", "==", targetType)]);
    return Array.from(dedup.values());
  }

  await runQ([where("is_public", "==", true)]);
  return Array.from(dedup.values());
}

async function hydrateEmbedRelations(
  db: Firestore,
  selectStr: string,
  rows: Record<string, unknown>[],
  currentUid: string | null,
): Promise<void> {
  if (rows.length === 0) return;

  if (/\bsounds\b/.test(selectStr)) {
    const soundIds = Array.from(
      new Set(
        rows
          .map((r) => r["sound_id"])
          .filter((v): v is string => typeof v === "string" && v.length > 0),
      ),
    );
    if (soundIds.length > 0) {
      const { doc, getDoc } = await import("firebase/firestore");
      const soundMap = new Map<string, Record<string, unknown>>();
      await Promise.all(
        soundIds.map(async (sid) => {
          const snap = await getDoc(doc(db, "sounds", sid)).catch(() => null);
          if (snap?.exists()) soundMap.set(sid, { id: snap.id, ...snap.data() });
        }),
      );
      for (const row of rows) {
        const sid = row["sound_id"];
        if (typeof sid === "string") {
          row["sounds"] = soundMap.get(sid) ?? null;
        }
      }
    }
  }

  if (/\bvideos\s*\(/.test(selectStr)) {
    const videoIds = Array.from(
      new Set(
        rows
          .map((r) => r["video_id"])
          .filter((v): v is string => typeof v === "string" && v.length > 0),
      ),
    );
    if (videoIds.length > 0) {
      const { doc, getDoc } = await import("firebase/firestore");
      const vMap = new Map<string, Record<string, unknown>>();
      await Promise.all(
        videoIds.map(async (vid) => {
          const snap = await getDoc(doc(db, "videos", vid)).catch(() => null);
          if (snap?.exists()) {
            const h = hydrateFromFirestore("videos", "videos", { id: snap.id, ...snap.data() });
            if (h["is_private"] === false || h["uid"] === currentUid) {
              vMap.set(vid, h);
            }
          }
        }),
      );
      for (const row of rows) {
        const vid = row["video_id"];
        if (typeof vid === "string") {
          row["videos"] = vMap.get(vid) ?? null;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Chainable Supabase-Compatible QueryBuilder
// ---------------------------------------------------------------------------
function createFirestoreQueryBuilder(table: string) {
  let mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  let selectCols = "*";
  let wantCount: "exact" | "planned" | "estimated" | null = null;
  let isHeadOnly = false;
  let singleMode: "none" | "single" | "maybeSingle" = "none";
  let mutationPayload: unknown = null;
  let upsertConflict: string | undefined;
  const filters: FilterOp[] = [];
  const orders: OrderSpec[] = [];
  let limitCount: number | null = null;
  let rangeSpec: { from: number; to: number } | null = null;

  async function syncPrivateAccountPii(
    db: Firestore,
    uid: string,
    fbUser: FirebaseUser | null,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const hasPii =
      "birthday" in payload ||
      "venmo_handle" in payload ||
      "email" in payload ||
      "phone" in payload;
    const { doc, getDoc, setDoc } = await import("firebase/firestore");
    const privRef = doc(db, "private_accounts", uid);
    const existingSnap = await getDoc(privRef).catch(() => null);
    if (!hasPii && existingSnap?.exists()) return;
    const existing = existingSnap?.exists() ? (existingSnap.data() as Record<string, unknown>) : {};
    const now = nowIso();
    const record: Record<string, unknown> = {
      uid,
      email: clampStr(payload["email"] ?? existing["email"] ?? fbUser?.email ?? "", 320),
      phone: clampStr(payload["phone"] ?? existing["phone"] ?? fbUser?.phoneNumber ?? "", 40),
      birthday: clampStr(payload["birthday"] ?? existing["birthday"] ?? "", 32),
      venmo_handle: clampStr(payload["venmo_handle"] ?? existing["venmo_handle"] ?? "", 80),
      settings_json: clampStr(existing["settings_json"] ?? "", 16000),
      coins_balance: nonNegInt(existing["coins_balance"], 0),
      subscription_plan_id: clampStr(existing["subscription_plan_id"] ?? "", 64),
      subscription_status: clampStr(existing["subscription_status"] ?? "", 32),
      age_verified: Boolean(existing["age_verified"]),
      adult_verified: Boolean(existing["adult_verified"]),
      created_at: clampStr(existing["created_at"] ?? now, 64) || now,
      updated_at: now,
    };
    await setDoc(privRef, record).catch(() => undefined);
  }

  async function execute(): Promise<QueryResult<unknown>> {
    try {
      if (
        table === "user_presence" ||
        table === "watch_history" ||
        table === "watch_history_settings"
      ) {
        return {
          data: singleMode === "none" ? [] : null,
          error: { message: "relation handled by direct Firestore store", code: "42P01" },
          count: 0,
        };
      }
      const db = await ensureFirebaseDb();
      if (!db) {
        return { data: singleMode === "none" ? [] : null, error: null, count: 0 };
      }
      const fbUser = getFirebaseAuth()?.currentUser ?? null;
      const uid = fbUser?.uid ?? null;
      const col = resolveTargetCol(table);
      const { deleteDoc, doc, getDoc, setDoc } = await import("firebase/firestore");

      if (mode === "insert" || mode === "upsert") {
        if (!uid) {
          return {
            data: null,
            error: { message: "Sign in to save changes.", code: "42501", status: 401 },
          };
        }
        const items = (Array.isArray(mutationPayload) ? mutationPayload : [mutationPayload]).filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === "object"),
        );
        const inserted: Record<string, unknown>[] = [];
        for (const item of items) {
          const { docId, data } = serializeForFirestore(table, item, uid);
          // For profiles upsert/insert, preserve existing handle/fields if merging
          const existingSnap =
            mode === "upsert" || upsertConflict
              ? await getDoc(doc(db, col, docId)).catch(() => null)
              : null;
          const finalData =
            existingSnap?.exists() && col === "profiles"
              ? {
                  ...existingSnap.data(),
                  ...data,
                  uid: existingSnap.data()["uid"] ?? data["uid"],
                  id: existingSnap.data()["id"] ?? data["id"],
                  created_at: existingSnap.data()["created_at"] ?? data["created_at"],
                }
              : existingSnap?.exists()
                ? {
                    ...existingSnap.data(),
                    ...data,
                    uid: existingSnap.data()["uid"] ?? data["uid"],
                    id: existingSnap.data()["id"] ?? data["id"],
                    created_at: existingSnap.data()["created_at"] ?? data["created_at"],
                  }
                : data;

          await setDoc(doc(db, col, docId), finalData);
          if (col === "profiles") {
            await syncPrivateAccountPii(db, uid, fbUser, item);
          }
          const hydrated = hydrateFromFirestore(table, col, finalData);
          inserted.push(hydrated);
          dispatchLocalDbChange(
            table,
            existingSnap?.exists() ? "UPDATE" : "INSERT",
            hydrated,
            existingSnap?.data() ?? {},
          );
        }
        const out = singleMode === "none" ? inserted : (inserted[0] ?? null);
        return { data: out, error: null, count: inserted.length };
      }

      // Fetch candidate rows for SELECT / UPDATE / DELETE
      const rawRows = await fetchRowsFromFirestore(db, table, filters, uid);
      let matched = rawRows.filter((row) => filters.every((f) => matchSingleFilter(row, f)));

      if (mode === "update") {
        if (!uid) {
          return {
            data: null,
            error: { message: "Sign in to update.", code: "42501", status: 401 },
          };
        }
        const patch = (mutationPayload ?? {}) as Record<string, unknown>;
        const updatedRows: Record<string, unknown>[] = [];
        for (const oldRow of matched) {
          const targetId = String(
            (oldRow as { __fsDocId?: string }).__fsDocId ?? makeDocId(oldRow["id"]),
          );
          const existingSnap = await getDoc(doc(db, col, targetId));
          if (!existingSnap.exists()) continue;
          const existingDoc = existingSnap.data() as Record<string, unknown>;
          const mergedRaw = { ...oldRow, ...patch, updated_at: nowIso() };
          const serialized = serializeForFirestore(
            table,
            mergedRaw,
            String(existingDoc["uid"] ?? uid),
            targetId,
          );
          // Enforce immutable keys on update
          serialized.data["uid"] = existingDoc["uid"];
          if ("id" in existingDoc) serialized.data["id"] = existingDoc["id"];
          if ("user_id" in existingDoc) serialized.data["user_id"] = existingDoc["user_id"];
          if ("table_name" in existingDoc)
            serialized.data["table_name"] = existingDoc["table_name"];
          if ("row_id" in existingDoc) serialized.data["row_id"] = existingDoc["row_id"];
          if ("created_at" in existingDoc)
            serialized.data["created_at"] = existingDoc["created_at"];
          await setDoc(doc(db, col, targetId), serialized.data);
          if (col === "profiles") {
            await syncPrivateAccountPii(db, uid, fbUser, patch);
          }
          const hydrated = hydrateFromFirestore(table, col, serialized.data);
          Object.defineProperty(hydrated, "__fsDocId", {
            value: targetId,
            enumerable: false,
            configurable: true,
          });
          updatedRows.push(hydrated);
          dispatchLocalDbChange(table, "UPDATE", hydrated, oldRow);
        }
        const out = singleMode === "none" ? updatedRows : (updatedRows[0] ?? null);
        return { data: out, error: null, count: updatedRows.length };
      }

      if (mode === "delete") {
        if (!uid) {
          return {
            data: null,
            error: { message: "Sign in to delete.", code: "42501", status: 401 },
          };
        }
        for (const oldRow of matched) {
          const targetId = String(
            (oldRow as { __fsDocId?: string }).__fsDocId ?? makeDocId(oldRow["id"]),
          );
          await deleteDoc(doc(db, col, targetId));
          dispatchLocalDbChange(table, "DELETE", {}, oldRow);
        }
        const out = singleMode === "none" ? matched : (matched[0] ?? null);
        return { data: out, error: null, count: matched.length };
      }

      // SELECT sorting & pagination
      if (orders.length > 0) {
        matched = [...matched].sort((a, b) => {
          for (const ord of orders) {
            const av = a[ord.col];
            const bv = b[ord.col];
            if (av === bv) continue;
            if (av === null || av === undefined) return 1;
            if (bv === null || bv === undefined) return -1;
            const cmp = av < bv ? -1 : 1;
            return ord.ascending ? cmp : -cmp;
          }
          return 0;
        });
      }

      const totalCount = matched.length;
      if (rangeSpec) {
        matched = matched.slice(rangeSpec.from, rangeSpec.to + 1);
      } else if (limitCount !== null) {
        matched = matched.slice(0, limitCount);
      }

      if (isHeadOnly) {
        return { data: null, error: null, count: wantCount ? totalCount : null };
      }

      await hydrateEmbedRelations(db, selectCols, matched, uid);

      if (singleMode === "single") {
        if (matched.length === 0) {
          return { data: null, error: { message: "No rows found", code: "PGRST116" } };
        }
        return { data: matched[0], error: null, count: wantCount ? totalCount : null };
      }
      if (singleMode === "maybeSingle") {
        return { data: matched[0] ?? null, error: null, count: wantCount ? totalCount : null };
      }
      return { data: matched, error: null, count: wantCount ? totalCount : null };
    } catch (err) {
      return {
        data: singleMode === "none" ? [] : null,
        error: toDbError(err, mode === "select" ? OperationType.LIST : OperationType.WRITE, table),
        count: 0,
      };
    }
  }

  const builder: Record<string, unknown> = {
    select(cols = "*", opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean }) {
      selectCols = cols;
      if (opts?.count) wantCount = opts.count;
      if (opts?.head) isHeadOnly = true;
      return builder;
    },
    insert(values: unknown) {
      mode = "insert";
      mutationPayload = values;
      return builder;
    },
    update(values: unknown) {
      mode = "update";
      mutationPayload = values;
      return builder;
    },
    upsert(values: unknown, opts?: { onConflict?: string }) {
      mode = "upsert";
      mutationPayload = values;
      upsertConflict = opts?.onConflict;
      return builder;
    },
    delete() {
      mode = "delete";
      return builder;
    },
    eq(col: string, val: unknown) {
      filters.push({ type: "eq", col, val });
      return builder;
    },
    neq(col: string, val: unknown) {
      filters.push({ type: "neq", col, val });
      return builder;
    },
    gt(col: string, val: unknown) {
      filters.push({ type: "gt", col, val });
      return builder;
    },
    gte(col: string, val: unknown) {
      filters.push({ type: "gte", col, val });
      return builder;
    },
    lt(col: string, val: unknown) {
      filters.push({ type: "lt", col, val });
      return builder;
    },
    lte(col: string, val: unknown) {
      filters.push({ type: "lte", col, val });
      return builder;
    },
    like(col: string, val: string) {
      filters.push({ type: "like", col, val });
      return builder;
    },
    ilike(col: string, val: string) {
      filters.push({ type: "ilike", col, val });
      return builder;
    },
    is(col: string, val: unknown) {
      filters.push({ type: "is", col, val });
      return builder;
    },
    in(col: string, vals: unknown[]) {
      filters.push({ type: "in", col, vals });
      return builder;
    },
    contains(col: string, val: unknown) {
      filters.push({ type: "contains", col, val });
      return builder;
    },
    containedBy() {
      return builder;
    },
    overlaps() {
      return builder;
    },
    textSearch(col: string, val: string) {
      filters.push({ type: "ilike", col, val: `%${val}%` });
      return builder;
    },
    match(obj: Record<string, unknown>) {
      for (const [k, v] of Object.entries(obj)) filters.push({ type: "eq", col: k, val: v });
      return builder;
    },
    not(col: string, op: string, val: unknown) {
      filters.push({ type: "not", col, op, val });
      return builder;
    },
    or(expr: string) {
      filters.push({ type: "or", expr });
      return builder;
    },
    filter(col: string, op: string, val: unknown) {
      if (
        op === "eq" ||
        op === "neq" ||
        op === "gt" ||
        op === "gte" ||
        op === "lt" ||
        op === "lte"
      ) {
        filters.push({ type: op, col, val });
      }
      return builder;
    },
    order(col: string, opts?: { ascending?: boolean }) {
      orders.push({ col, ascending: opts?.ascending !== false });
      return builder;
    },
    limit(n: number) {
      limitCount = n;
      return builder;
    },
    range(from: number, to: number) {
      rangeSpec = { from, to };
      return builder;
    },
    single() {
      singleMode = "single";
      return builder;
    },
    maybeSingle() {
      singleMode = "maybeSingle";
      return builder;
    },
    returns() {
      return builder;
    },
    throwOnError() {
      return builder;
    },
    csv: async () => ({ data: "", error: null }),
    then(
      onFulfilled?: ((value: QueryResult) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null,
    ) {
      return execute().then(onFulfilled, onRejected);
    },
    catch(onRejected?: ((reason: unknown) => unknown) | null) {
      return execute().catch(onRejected);
    },
    finally(onFinally?: (() => void) | null) {
      return execute().finally(onFinally);
    },
  };

  return builder;
}

// ---------------------------------------------------------------------------
// Firestore RPC Dispatcher (Covers Coolerup RPC functions cleanly)
// ---------------------------------------------------------------------------
async function executeFirestoreRpc(
  fn: string,
  args: Record<string, unknown> = {},
): Promise<QueryResult<unknown>> {
  const db = await ensureFirebaseDb();
  const fbUser = getFirebaseAuth()?.currentUser ?? null;
  const uid = fbUser?.uid ?? null;

  if (
    fn === "account_id_required" ||
    fn === "is_banned" ||
    fn === "am_i_admin" ||
    fn === "is_owner"
  ) {
    return { data: false, error: null };
  }
  if (fn === "account_id_approved" || fn === "can_notify") {
    return { data: Boolean(uid || fn === "account_id_approved"), error: null };
  }
  if (fn === "my_account_access") {
    return { data: { required: false, approved: true, status: "approved" }, error: null };
  }
  if (fn === "my_ban_status" || fn === "ban_status_for_handle" || fn === "my_strike_status") {
    return { data: { banned: false, strikes: 0, muted_until: null }, error: null };
  }
  if (fn === "my_warning_count") {
    return { data: 0, error: null };
  }
  if (
    fn === "banned_handles" ||
    fn === "public_verified_accounts" ||
    fn === "my_purchased_videos" ||
    fn === "my_paid_video_entitlements" ||
    fn === "my_code_subscriptions"
  ) {
    return { data: [], error: null };
  }
  if (fn === "is_banned_username" || fn === "is_reserved_username" || fn === "has_role") {
    return { data: false, error: null };
  }
  if (fn === "my_offline_entitlement") {
    return { data: { active: false, plan_id: null }, error: null };
  }
  if (fn === "app_status") {
    return { data: { offline: false, message: null }, error: null };
  }
  if (fn === "restore_all_taken_down_content") {
    return { data: { restored: 0 }, error: null };
  }
  if (fn === "profile_plan_badge") {
    return { data: null, error: null };
  }
  if (fn === "public_account_settings") {
    return { data: [], error: null };
  }

  if (!db) {
    return { data: null, error: null };
  }

  const { collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, updateDoc, where } =
    await import("firebase/firestore");

  if (fn === "my_profile") {
    if (!uid) return { data: [], error: null };
    const snap = await getDoc(doc(db, "profiles", uid)).catch(() => null);
    if (!snap?.exists()) return { data: [], error: null };
    const profileRow = hydrateFromFirestore("profiles", "profiles", {
      id: snap.id,
      ...snap.data(),
    });
    const privSnap = await getDoc(doc(db, "private_accounts", uid)).catch(() => null);
    const priv = privSnap?.exists() ? privSnap.data() : {};
    return {
      data: [
        {
          ...profileRow,
          birthday: (priv["birthday"] as string) || null,
          venmo_handle: (priv["venmo_handle"] as string) || null,
        },
      ],
      error: null,
    };
  }

  if (fn === "follower_count") {
    const targetId = typeof args["_user_id"] === "string" ? args["_user_id"] : uid;
    if (!targetId) return { data: 0, error: null };
    const profSnap = await getDoc(doc(db, "profiles", targetId)).catch(() => null);
    const handle = profSnap?.exists() ? String(profSnap.data()["handle"] ?? "") : "";
    if (!handle) return { data: 0, error: null };
    const fSnap = await getDocs(
      query(
        collection(db, "follows"),
        where("is_public", "==", true),
        where("following_username", "==", handle),
      ),
    ).catch(() => null);
    return { data: fSnap?.size ?? 0, error: null };
  }

  if (fn === "profile_public_counts") {
    const targetUsername = normHandle(args["_username"] ?? args["p_username"], "");
    if (!targetUsername) {
      return { data: [{ followers: 0, following: 0, likes: 0 }], error: null };
    }
    const [flwr, flwing, lks] = await Promise.all([
      getDocs(
        query(
          collection(db, "follows"),
          where("is_public", "==", true),
          where("following_username", "==", targetUsername),
        ),
      ).catch(() => null),
      getDocs(
        query(
          collection(db, "follows"),
          where("is_public", "==", true),
          where("follower_username", "==", targetUsername),
        ),
      ).catch(() => null),
      getDocs(
        query(
          collection(db, "likes"),
          where("is_public", "==", true),
          where("owner_username", "==", targetUsername),
        ),
      ).catch(() => null),
    ]);
    return {
      data: [{ followers: flwr?.size ?? 0, following: flwing?.size ?? 0, likes: lks?.size ?? 0 }],
      error: null,
    };
  }

  if (fn === "personalized_feed_ids") {
    const snap = await getDocs(
      query(
        collection(db, "videos"),
        where("is_private", "==", false),
        where("hidden", "==", false),
      ),
    ).catch(() => null);
    const ids = snap
      ? snap.docs
          .map((d) => ({ id: d.id, created_at: String(d.data()["created_at"] ?? "") }))
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
          .map((d) => d.id)
      : [];
    return { data: ids, error: null };
  }

  if (fn === "create_sound_from_video") {
    const videoId = clampStr(args["_video_id"], 128);
    if (!uid || !videoId) return { data: null, error: null };
    const vSnap = await getDoc(doc(db, "videos", videoId)).catch(() => null);
    if (!vSnap?.exists()) return { data: null, error: null };
    const v = vSnap.data();
    const soundId = `snd_${videoId}`.slice(0, 128);
    const sRef = doc(db, "sounds", soundId);
    const existing = await getDoc(sRef).catch(() => null);
    if (!existing?.exists()) {
      const soundData = serializeForFirestore(
        "sounds",
        {
          id: soundId,
          title: `Original sound - @${String(v["username"] ?? "creator")}`,
          audio_url: String(v["video_url"] ?? ""),
          creator_username: String(v["username"] ?? "creator"),
          original_video_id: videoId,
          source: "own",
          is_public: true,
        },
        uid,
        soundId,
      ).data;
      await setDoc(sRef, soundData);
    }
    return { data: soundId, error: null };
  }

  if (
    fn === "increment_share" ||
    fn === "increment_sound_play" ||
    fn === "increment_sound_use" ||
    fn === "increment_full_video_views" ||
    fn === "increment_gif_use"
  ) {
    const targetCol =
      fn === "increment_share"
        ? "videos"
        : fn === "increment_full_video_views"
          ? "full_videos"
          : fn === "increment_gif_use"
            ? "gifs"
            : "sounds";
    const id = clampStr(
      args["_video_id"] ?? args["_sound_id"] ?? args["_gif_id"] ?? args["p_id"],
      128,
    );
    const field =
      fn === "increment_share"
        ? "shares_count"
        : fn === "increment_full_video_views"
          ? "views_count"
          : fn === "increment_sound_play"
            ? "plays_count"
            : "uses_count";
    if (id && uid) {
      const ref = doc(db, targetCol, id);
      const snap = await getDoc(ref).catch(() => null);
      if (snap?.exists() && snap.data()["uid"] === uid) {
        const nextVal = nonNegInt(snap.data()[field], 0) + 1;
        await updateDoc(ref, {
          [field]: nextVal,
          ...(targetCol === "videos" || targetCol === "full_videos"
            ? { updated_at: nowIso() }
            : {}),
        }).catch(() => undefined);
      }
    }
    return { data: null, error: null };
  }

  if (fn === "delete_dm_message") {
    const id = clampStr(args["_message_id"] ?? args["p_message_id"], 128);
    if (id && uid) {
      await deleteDoc(doc(db, "direct_messages", id)).catch(() => undefined);
    }
    return { data: true, error: null };
  }

  if (fn === "open_view_once_dm") {
    const id = clampStr(args["_message_id"] ?? args["p_message_id"], 128);
    if (id && uid) {
      await updateDoc(doc(db, "direct_messages", id), {
        opened_at: nowIso(),
        is_read: true,
      }).catch(() => undefined);
    }
    return { data: true, error: null };
  }

  if (fn === "claim_free_subscription") {
    if (!uid) return { data: null, error: { message: "Sign in required", code: "42501" } };
    const planId = clampStr(args["_plan_id"] ?? args["plan_id"], 64);
    const { data: countData } = await executeFirestoreRpc("follower_count", { _user_id: uid });
    const count = nonNegInt(countData, 0);
    const reqFollowers =
      planId === "vip" ? 300 : planId === "pro" ? 200 : planId === "plus" ? 100 : 0;
    if (!planId || (reqFollowers > 0 && count < reqFollowers)) {
      return {
        data: {
          ok: false,
          insufficientFollowers: true,
          followerCount: count,
          requiredFollowers: reqFollowers,
        },
        error: null,
      };
    }
    const serialized = serializeForFirestore(
      "user_subscriptions",
      {
        user_id: uid,
        plan_id: planId,
        plan_name: planId,
        status: "active",
        billing_interval: "monthly",
        source: "free",
        auto_renew: false,
      },
      uid,
    );
    await setDoc(doc(db, serialized.col, serialized.docId), serialized.data);
    return {
      data: { ok: true, planId, followerCount: count, requiredFollowers: reqFollowers },
      error: null,
    };
  }

  if (
    fn === "parent_controls_get" ||
    fn === "parent_controls_update" ||
    fn === "parent_pin_set" ||
    fn === "parent_pin_check" ||
    fn === "kids_mode_set"
  ) {
    if (!uid) return { data: null, error: { message: "Sign in required", code: "42501" } };
    const docId = `ar_parent_controls_${hashId(`${uid}|${uid}`)}`;
    const ref = doc(db, "app_records", docId);
    const snap = await getDoc(ref).catch(() => null);
    let current: Record<string, unknown> = {};
    if (snap?.exists()) {
      try {
        current = JSON.parse(String(snap.data()["payload_json"] ?? "{}")) as Record<
          string,
          unknown
        >;
      } catch {
        current = {};
      }
    }
    const storedPin = typeof current["pin"] === "string" ? current["pin"] : "";
    const pinOk = (candidate: unknown) =>
      Boolean(storedPin && typeof candidate === "string" && candidate.trim() === storedPin);

    if (fn === "parent_controls_get") {
      return {
        data: {
          has_pin: Boolean(storedPin),
          age_group: current["age_group"] ?? "older",
          time_limit_minutes: current["time_limit_minutes"] ?? null,
          blocked_video_ids: Array.isArray(current["blocked_video_ids"])
            ? current["blocked_video_ids"]
            : [],
          blocked_creators: Array.isArray(current["blocked_creators"])
            ? current["blocked_creators"]
            : [],
          kids_mode_active: Boolean(current["kids_mode_active"]),
          updated_at: current["updated_at"] ?? null,
        },
        error: null,
      };
    }

    if (fn === "parent_pin_check") {
      return { data: pinOk(args["p_pin"]), error: null };
    }

    let nextPayload: Record<string, unknown> = { ...current };
    if (fn === "parent_controls_update") {
      if (current["kids_mode_active"] === true) {
        return { data: null, error: { message: "Exit Kids Mode to change Parent Controls." } };
      }
      nextPayload = {
        ...current,
        age_group: args["p_age_group"] ?? current["age_group"] ?? "older",
        time_limit_minutes: args["p_time_limit_minutes"] ?? null,
        blocked_video_ids: Array.isArray(args["p_blocked_video_ids"])
          ? args["p_blocked_video_ids"]
          : [],
        blocked_creators: Array.isArray(args["p_blocked_creators"])
          ? args["p_blocked_creators"]
          : [],
      };
    } else if (fn === "parent_pin_set") {
      const currPin = args["p_current_pin"];
      const nextPin = typeof args["p_new_pin"] === "string" ? args["p_new_pin"].trim() : "";
      if (!/^\d{4}$/.test(nextPin)) {
        return { data: null, error: { message: "Enter a 4-digit Parent PIN." } };
      }
      if (storedPin && !pinOk(currPin)) {
        return { data: null, error: { message: "Current Parent PIN is incorrect." } };
      }
      nextPayload = { ...current, pin: nextPin };
    } else if (fn === "kids_mode_set") {
      if (!storedPin || !pinOk(args["p_pin"])) {
        return { data: null, error: { message: "Wrong Parent PIN." } };
      }
      nextPayload = { ...current, kids_mode_active: Boolean(args["p_active"]) };
    }

    const serialized = serializeForFirestore("parent_controls", nextPayload, uid, docId);
    if (snap?.exists()) serialized.data["created_at"] = snap.data()["created_at"] ?? nowIso();
    await setDoc(ref, serialized.data);
    return { data: true, error: null };
  }

  return { data: null, error: null };
}

// ---------------------------------------------------------------------------
// Public Factory: Real Firestore + Firebase Auth + Local Media Storage Client
// ---------------------------------------------------------------------------
export function createFirestoreClient(): SupabaseClient<Database> {
  const client = {
    auth: {
      getSession: async () => {
        const auth = await ensureFirebaseAuth();
        const session = await buildFirebaseSession(auth?.currentUser ?? null);
        return { data: { session }, error: null };
      },
      getUser: async () => {
        const auth = await ensureFirebaseAuth();
        const fb = auth?.currentUser ?? null;
        return { data: { user: fb ? mapFirebaseUser(fb) : null }, error: null };
      },
      getClaims: async () => {
        const auth = await ensureFirebaseAuth();
        const fb = auth?.currentUser ?? null;
        return {
          data: fb ? { claims: { sub: fb.uid, email: fb.email ?? undefined } } : null,
          error: null,
        };
      },
      onAuthStateChange: (cb: (event: string, session: Session | null) => void) => {
        let active = true;
        let unsubscribeFirebase: (() => void) | null = null;
        void ensureFirebaseAuth().then(async (auth) => {
          if (!active || !auth) return;
          const { onAuthStateChanged } = await import("firebase/auth");
          unsubscribeFirebase = onAuthStateChanged(auth, (fb) => {
            if (!active) return;
            void buildFirebaseSession(fb).then((session) => {
              if (active) cb(session ? "SIGNED_IN" : "SIGNED_OUT", session);
            });
          });
        });
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                active = false;
                unsubscribeFirebase?.();
              },
            },
          },
        };
      },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const auth = await ensureFirebaseAuth();
        if (!auth) {
          return { data: { user: null, session: null }, error: { message: "Auth unavailable" } };
        }
        try {
          const { signInWithEmailAndPassword } = await import("firebase/auth");
          const cred = await signInWithEmailAndPassword(auth, email, password);
          markFirebaseSessionActive(true);
          const session = await buildFirebaseSession(cred.user);
          return { data: { user: session?.user ?? null, session }, error: null };
        } catch (err) {
          const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
          const rawMessage = err instanceof Error ? err.message : "Email sign-in failed";
          const message =
            code === "auth/operation-not-allowed"
              ? "Email/Password sign-in isn't enabled in Firebase Console yet (Authentication → Sign-in method). You can sign in with Google or Phone."
              : rawMessage;
          return { data: { user: null, session: null }, error: { message } };
        }
      },
      signUp: async ({ email, password }: { email: string; password: string }) => {
        const auth = await ensureFirebaseAuth();
        if (!auth) {
          return { data: { user: null, session: null }, error: { message: "Auth unavailable" } };
        }
        try {
          const { createUserWithEmailAndPassword, sendEmailVerification } =
            await import("firebase/auth");
          const cred = await createUserWithEmailAndPassword(auth, email, password);
          markFirebaseSessionActive(true);
          void sendEmailVerification(cred.user).catch(() => undefined);
          const session = await buildFirebaseSession(cred.user);
          return { data: { user: session?.user ?? null, session }, error: null };
        } catch (err) {
          const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
          const rawMessage = err instanceof Error ? err.message : "Account creation failed";
          const message =
            code === "auth/operation-not-allowed"
              ? "Email/Password sign-up isn't enabled in Firebase Console yet (Authentication → Sign-in method). You can use Google or Phone right now."
              : rawMessage;
          return { data: { user: null, session: null }, error: { message } };
        }
      },
      signInWithOtp: async () => ({
        data: { user: null, session: null },
        error: { message: "Use the Phone tab to sign in with SMS." },
      }),
      verifyOtp: async () => ({
        data: { user: null, session: null },
        error: { message: "Use the Phone tab to verify SMS." },
      }),
      signInWithOAuth: async () => {
        const { signInWithFirebaseGoogle } = await import("@/lib/firebase");
        const res = await signInWithFirebaseGoogle();
        return {
          data: { provider: "google", url: null },
          error: res.error ? { message: res.error.message } : null,
        };
      },
      signOut: async () => {
        markFirebaseSessionActive(false);
        const auth = await ensureFirebaseAuth();
        if (auth) {
          const { signOut } = await import("firebase/auth");
          await signOut(auth).catch(() => undefined);
        }
        return { error: null };
      },
      resetPasswordForEmail: async (email: string) => {
        const auth = await ensureFirebaseAuth();
        if (!auth) return { data: {}, error: { message: "Auth unavailable" } };
        try {
          const { sendPasswordResetEmail } = await import("firebase/auth");
          await sendPasswordResetEmail(auth, email);
          return { data: {}, error: null };
        } catch (err) {
          return {
            data: {},
            error: { message: err instanceof Error ? err.message : "Reset failed" },
          };
        }
      },
      updateUser: async () => {
        const auth = await ensureFirebaseAuth();
        const fb = auth?.currentUser ?? null;
        return { data: { user: fb ? mapFirebaseUser(fb) : null }, error: null };
      },
      setSession: async () => {
        const auth = await ensureFirebaseAuth();
        const session = await buildFirebaseSession(auth?.currentUser ?? null);
        return { data: { user: session?.user ?? null, session }, error: null };
      },
      refreshSession: async () => {
        const auth = await ensureFirebaseAuth();
        const fb = auth?.currentUser ?? null;
        if (fb) await fb.getIdToken(true).catch(() => undefined);
        const session = await buildFirebaseSession(fb);
        return { data: { user: session?.user ?? null, session }, error: null };
      },
    },
    from: (table: string) => createFirestoreQueryBuilder(table),
    rpc: (fn: string, args?: Record<string, unknown>) => ({
      then: (
        onFulfilled?: ((value: QueryResult) => unknown) | null,
        onRejected?: ((reason: unknown) => unknown) | null,
      ) => executeFirestoreRpc(fn, args).then(onFulfilled, onRejected),
      catch: (onRejected?: ((reason: unknown) => unknown) | null) =>
        executeFirestoreRpc(fn, args).catch(onRejected),
      finally: (onFinally?: (() => void) | null) =>
        executeFirestoreRpc(fn, args).finally(onFinally),
      single: async () => executeFirestoreRpc(fn, args),
      maybeSingle: async () => executeFirestoreRpc(fn, args),
    }),
    channel: (name: string) => {
      if (!activeChannels.has(name)) {
        activeChannels.set(name, { handlers: [], presenceState: {} });
      }
      const chState = activeChannels.get(name)!;
      const chObj = {
        on(
          event: string,
          filter: Record<string, unknown> | ((p: unknown) => void),
          cb?: (p: unknown) => void,
        ) {
          if (typeof filter === "function") {
            chState.handlers.push({ event, cb: filter });
          } else if (cb) {
            chState.handlers.push({ event, filter, cb });
          }
          return chObj;
        },
        subscribe(cb?: (status: string) => void) {
          getRealtimeBroadcast();
          if (typeof cb === "function") cb("SUBSCRIBED");
          return chObj;
        },
        unsubscribe: async () => {
          activeChannels.delete(name);
          return "ok";
        },
        send: async (msg: { type?: string; event?: string; payload?: unknown }) => {
          chState.handlers.forEach((h) => {
            if (h.event === "broadcast") h.cb({ event: msg.event, payload: msg.payload });
          });
          try {
            getRealtimeBroadcast()?.postMessage({
              kind: "broadcast",
              channel: name,
              event: msg.event,
              payload: msg.payload,
            });
          } catch {
            /* ignore */
          }
          return "ok";
        },
        track: async (payload: unknown) => {
          chState.presenceState["self"] = [payload];
          chState.handlers.forEach((h) => {
            if (h.event === "presence") h.cb({ event: "sync" });
          });
          return "ok";
        },
        untrack: async () => {
          delete chState.presenceState["self"];
          return "ok";
        },
        presenceState: () => chState.presenceState,
      };
      return chObj;
    },
    removeChannel: async (ch: { unsubscribe?: () => Promise<string> }) => {
      await ch?.unsubscribe?.();
      return "ok";
    },
    removeAllChannels: async () => {
      activeChannels.clear();
      return [];
    },
    getChannels: () => Array.from(activeChannels.keys()),
    storage: {
      from: (bucket: string) => {
        const makeMediaUrl = (filePath: string) =>
          `/api/media/file?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(filePath)}`;
        return {
          getPublicUrl: (filePath: string) => ({
            data: { publicUrl: makeMediaUrl(filePath) },
          }),
          createSignedUrl: async (filePath: string, _expiresIn: number) => ({
            data: { signedUrl: makeMediaUrl(filePath) },
            error: null,
          }),
          createSignedUrls: async (paths: string[], _expiresIn: number) => ({
            data: paths.map((p) => ({ error: null, path: p, signedUrl: makeMediaUrl(p) })),
            error: null,
          }),
          upload: async (filePath: string, fileBody: Blob | File | ArrayBuffer | Uint8Array) => {
            try {
              const auth = await ensureFirebaseAuth();
              const token = auth?.currentUser ? await auth.currentUser.getIdToken() : "";
              if (!token) {
                return {
                  data: null,
                  error: { message: "Sign in to upload media.", status: 401 },
                };
              }
              const form = new FormData();
              const blob =
                fileBody instanceof Blob
                  ? fileBody
                  : new Blob([
                      fileBody instanceof Uint8Array ? new Uint8Array(fileBody) : fileBody,
                    ]);
              form.set("file", blob);
              form.set("bucket", bucket);
              form.set("path", filePath);
              const res = await fetch(
                `/api/media/upload?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(filePath)}`,
                {
                  method: "POST",
                  headers: { Authorization: `Bearer ${token}` },
                  body: form,
                },
              );
              const payload = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                error?: string;
                path?: string;
              };
              if (!res.ok || payload.ok === false) {
                return {
                  data: null,
                  error: { message: payload.error || "Upload failed", status: res.status },
                };
              }
              return {
                data: {
                  id: filePath,
                  path: payload.path ?? filePath,
                  fullPath: `${bucket}/${filePath}`,
                },
                error: null,
              };
            } catch (err) {
              return {
                data: null,
                error: { message: err instanceof Error ? err.message : "Upload failed" },
              };
            }
          },
          download: async (filePath: string) => {
            try {
              const res = await fetch(makeMediaUrl(filePath));
              if (!res.ok) return { data: null, error: { message: "Media not found" } };
              return { data: await res.blob(), error: null };
            } catch (err) {
              return {
                data: null,
                error: { message: err instanceof Error ? err.message : "Download failed" },
              };
            }
          },
          remove: async (_paths: string[]) => ({ data: [], error: null }),
          list: async () => ({ data: [], error: null }),
        };
      },
    },
    functions: {
      invoke: async () => ({ data: null, error: null }),
    },
  };

  Object.defineProperty(client, "__isFirestoreAdapter", { value: true, enumerable: false });
  return client as unknown as SupabaseClient<Database>;
}

export function isFirestoreClient(client: unknown): boolean {
  return Boolean(
    client &&
    typeof client === "object" &&
    (client as { __isFirestoreAdapter?: boolean }).__isFirestoreAdapter === true,
  );
}
