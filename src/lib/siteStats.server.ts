import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { resolveSupabaseUrl } from "@/integrations/supabase/project";
import {
  firestoreRestGetPublicDoc,
  firestoreRestRunPublicQuery,
} from "@/integrations/supabase/firestoreRest";

export const ACTIVE_VISITOR_WINDOW_MS = 5 * 60 * 1000;
const MAX_TRACKED_VISITORS = 50_000;

export type PublicSiteStats = {
  /** Number of unique active people currently on the app (within 5-minute window). */
  activeUsersNow: number;
  /** Cumulative number of people who have been on the app. */
  totalPeopleVisited: number;
  /** Registered public creator accounts persisted in the database. */
  registeredAccounts: number;
  /** ISO-8601 UTC timestamp when stats were measured. */
  measuredAt: string;
};

type VisitorTrackerState = {
  activeVisitors: Map<string, number>;
  seenVisitorIds: Set<string>;
  overflowSeenCount: number;
  peakActiveUsers: number;
};

const tracker: VisitorTrackerState = {
  activeVisitors: new Map(),
  seenVisitorIds: new Set(),
  overflowSeenCount: 0,
  peakActiveUsers: 0,
};

function isValidOpaqueVisitorId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{8,128}$/.test(id);
}

function pruneExpiredVisitors(nowMs: number): void {
  const cutoff = nowMs - ACTIVE_VISITOR_WINDOW_MS;
  for (const [id, lastSeen] of tracker.activeVisitors.entries()) {
    if (lastSeen < cutoff) {
      tracker.activeVisitors.delete(id);
    }
  }
}

function totalMemoryVisitorsCount(): number {
  return tracker.seenVisitorIds.size + tracker.overflowSeenCount;
}

function rememberVisitorId(visitorId: string): void {
  if (tracker.seenVisitorIds.has(visitorId)) return;
  if (tracker.seenVisitorIds.size >= MAX_TRACKED_VISITORS) {
    tracker.overflowSeenCount += 1;
    return;
  }
  tracker.seenVisitorIds.add(visitorId);
}

export function resetSiteStatsForTests(): void {
  tracker.activeVisitors.clear();
  tracker.seenVisitorIds.clear();
  tracker.overflowSeenCount = 0;
  tracker.peakActiveUsers = 0;
}

export async function recordServerVisitorPing(input: {
  visitorId?: string | null;
  active?: boolean;
}): Promise<PublicSiteStats> {
  const now = Date.now();
  pruneExpiredVisitors(now);

  if (isValidOpaqueVisitorId(input.visitorId)) {
    rememberVisitorId(input.visitorId);
    if (input.active === false) {
      tracker.activeVisitors.delete(input.visitorId);
    } else {
      tracker.activeVisitors.set(input.visitorId, now);
    }
  }

  if (tracker.activeVisitors.size > tracker.peakActiveUsers) {
    tracker.peakActiveUsers = tracker.activeVisitors.size;
  }

  return getPublicSiteStats();
}

async function fetchSupabaseStatsCounts(nowMs: number): Promise<{
  profilesCount: number;
  onlinePresenceCount: number;
} | null> {
  const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  const pubKey =
    process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  const key = serviceKey || pubKey;
  const url = resolveSupabaseUrl(process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"]);
  if (!key || !url) return null;

  try {
    const client = createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const headers = new Headers(init?.headers);
          if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
            headers.delete("Authorization");
          }
          headers.set("apikey", key);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          try {
            return await fetch(input, {
              ...init,
              headers,
              signal: init?.signal ?? controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        },
      },
    });

    const cutoffIso = new Date(nowMs - ACTIVE_VISITOR_WINDOW_MS).toISOString();
    const [profilesRes, presenceRes] = await Promise.all([
      client.from("profiles").select("id", { count: "exact", head: true }),
      (
        client as unknown as {
          from: (t: string) => {
            select: (
              c: string,
              o: { count: "exact"; head: true },
            ) => {
              eq: (
                col: string,
                v: boolean,
              ) => {
                gte: (
                  col: string,
                  v: string,
                ) => Promise<{ count: number | null; error: { message?: string } | null }>;
              };
            };
          };
        }
      )
        .from("user_presence")
        .select("handle", { count: "exact", head: true })
        .eq("is_online", true)
        .gte("last_active", cutoffIso),
    ]);

    return {
      profilesCount: typeof profilesRes.count === "number" ? profilesRes.count : 0,
      onlinePresenceCount:
        !presenceRes.error && typeof presenceRes.count === "number" ? presenceRes.count : 0,
    };
  } catch {
    return null;
  }
}

async function fetchFirestoreStatsCounts(nowMs: number): Promise<{
  profilesCount: number;
  persistedTotalVisits: number;
  recentActiveUsers: number;
}> {
  try {
    const [globalDoc, publicProfiles] = await Promise.all([
      firestoreRestGetPublicDoc("site_stats", "global", 2200),
      firestoreRestRunPublicQuery("profiles", [{ field: "is_public", value: true }], 1000),
    ]);

    const persistedTotalVisits =
      typeof globalDoc?.["total_visits"] === "number" &&
      Number.isFinite(globalDoc["total_visits"]) &&
      globalDoc["total_visits"] >= 0
        ? Math.floor(globalDoc["total_visits"])
        : 0;

    let recentActiveUsers = 0;
    const updatedAtRaw = globalDoc?.["updated_at"];
    const lastActiveRaw = globalDoc?.["last_active_users"];
    if (typeof updatedAtRaw === "string" && typeof lastActiveRaw === "number") {
      const updatedMs = Date.parse(updatedAtRaw);
      if (Number.isFinite(updatedMs) && nowMs - updatedMs <= ACTIVE_VISITOR_WINDOW_MS) {
        recentActiveUsers = Math.max(0, Math.floor(lastActiveRaw));
      }
    }

    return {
      profilesCount: publicProfiles.length,
      persistedTotalVisits,
      recentActiveUsers,
    };
  } catch {
    return {
      profilesCount: 0,
      persistedTotalVisits: 0,
      recentActiveUsers: 0,
    };
  }
}

export async function getPublicSiteStats(): Promise<PublicSiteStats> {
  const now = Date.now();
  pruneExpiredVisitors(now);

  const [sbStats, fsStats] = await Promise.all([
    fetchSupabaseStatsCounts(now),
    fetchFirestoreStatsCounts(now),
  ]);

  const registeredAccounts = Math.max(sbStats?.profilesCount ?? 0, fsStats.profilesCount);
  const activeUsersNow = Math.max(
    tracker.activeVisitors.size,
    sbStats?.onlinePresenceCount ?? 0,
    fsStats.recentActiveUsers,
  );
  const totalPeopleVisited = Math.max(
    totalMemoryVisitorsCount(),
    fsStats.persistedTotalVisits,
    registeredAccounts,
    activeUsersNow,
  );

  return {
    activeUsersNow,
    totalPeopleVisited,
    registeredAccounts,
    measuredAt: new Date(now).toISOString(),
  };
}
