import { supabase } from "@/integrations/supabase/client";
import { resolveAvatarUrl } from "@/components/EditProfileDialog";

const POSITIVE_TTL_MS = 10 * 60 * 1000;
const NEGATIVE_TTL_MS = 45 * 1000;

type CacheEntry = {
  url: string | null;
  expiresAt: number;
};

const avatarCache = new Map<string, CacheEntry>();
const inflightLookups = new Map<string, Promise<string | null>>();

let listenerBound = false;
function ensureProfileChangeListener() {
  if (listenerBound || typeof window === "undefined") return;
  listenerBound = true;
  window.addEventListener("loop-profile-changed", () => {
    clearUserAvatarCache();
  });
}

export function clearUserAvatarCache(): void {
  avatarCache.clear();
  inflightLookups.clear();
}

export function normalizeAvatarHandle(username?: string | null): string {
  return (username ?? "").trim().replace(/^@+/, "");
}

function cacheKeysFor(userId?: string | null, cleanHandle?: string): string[] {
  const keys: string[] = [];
  if (userId && userId.trim()) keys.push(`id:${userId.trim()}`);
  if (cleanHandle) keys.push(`handle:${cleanHandle.toLowerCase()}`);
  return keys;
}

async function queryProfileAvatar(
  column: "id" | "handle",
  value: string,
  caseInsensitive = false,
): Promise<string | null> {
  try {
    const table = supabase.from("profiles") as unknown as {
      select?: (cols: string) => Record<string, unknown>;
    };
    if (!table || typeof table.select !== "function") return null;
    const sel = table.select("avatar_url") as
      | {
          eq?: (col: string, val: string) => unknown;
          ilike?: (col: string, val: string) => unknown;
        }
      | undefined;
    if (!sel) return null;

    let query: unknown = null;
    if (caseInsensitive && typeof sel.ilike === "function") {
      query = sel.ilike(column, value);
    } else if (typeof sel.eq === "function") {
      query = sel.eq(column, value);
    } else {
      return null;
    }

    const q = query as
      | {
          limit?: (n: number) => unknown;
          maybeSingle?: () => Promise<{ data?: unknown }>;
          single?: () => Promise<{ data?: unknown }>;
        }
      | undefined;
    if (!q) return null;

    const limited = (typeof q.limit === "function" ? q.limit(1) : q) as {
      maybeSingle?: () => Promise<{ data?: unknown }>;
      single?: () => Promise<{ data?: unknown }>;
    };

    const res =
      typeof limited.maybeSingle === "function"
        ? await limited.maybeSingle()
        : typeof limited.single === "function"
          ? await limited.single()
          : await (limited as unknown as Promise<{ data?: unknown }>);

    const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
    const raw = (row as { avatar_url?: string | null } | null | undefined)?.avatar_url;
    return typeof raw === "string" && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export async function safeResolveAvatarUrl(
  rawUrl: string | null | undefined,
): Promise<string | null> {
  if (!rawUrl || !rawUrl.trim()) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("avatars:")) return trimmed;
  try {
    return await resolveAvatarUrl(trimmed);
  } catch {
    return null;
  }
}

/**
 * Look up a user's avatar URL from `profiles` by `userId` (preferred) or
 * `username`, resolving `avatars:` storage refs and deduplicating requests.
 */
export async function loadUserAvatar(opts: {
  userId?: string | null | undefined;
  username?: string | null | undefined;
}): Promise<string | null> {
  ensureProfileChangeListener();
  const cleanId = opts.userId?.trim() || "";
  const cleanHandle = normalizeAvatarHandle(opts.username);
  const keys = cacheKeysFor(cleanId, cleanHandle);
  if (keys.length === 0) return null;

  const now = Date.now();
  for (const key of keys) {
    const hit = avatarCache.get(key);
    if (hit) {
      if (hit.expiresAt > now) return hit.url;
      avatarCache.delete(key);
    }
  }

  const lookupKey = keys[0]!;
  const pending = inflightLookups.get(lookupKey);
  if (pending) return pending;

  const promise = (async () => {
    try {
      let raw: string | null = null;

      if (cleanId) {
        raw = await queryProfileAvatar("id", cleanId, false);
      }

      if (!raw && cleanHandle) {
        raw = await queryProfileAvatar("handle", cleanHandle, false);
        if (!raw) {
          raw = await queryProfileAvatar("handle", cleanHandle, true);
        }
        if (!raw && cleanHandle !== cleanHandle.toLowerCase()) {
          raw = await queryProfileAvatar("handle", cleanHandle.toLowerCase(), false);
        }
      }

      const resolved = await safeResolveAvatarUrl(raw);
      const ttl = resolved ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
      const entry: CacheEntry = { url: resolved, expiresAt: Date.now() + ttl };
      for (const key of keys) {
        avatarCache.set(key, entry);
      }
      return resolved;
    } catch {
      return null;
    } finally {
      inflightLookups.delete(lookupKey);
    }
  })();

  inflightLookups.set(lookupKey, promise);
  return promise;
}
