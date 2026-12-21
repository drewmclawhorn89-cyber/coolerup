import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Followers needed to request account verification (enforced in the database too). */
export const REQUIRED_FOLLOWERS = 10_000;

/** Followers needed to turn on Creator subscriptions (enforced in the database too). */
export const CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS = 500;

/** Followers needed to browse or post Marketplace listings. */
export const MARKETPLACE_REQUIRED_FOLLOWERS = 100;

export function normalizeFollowerCount(count: number): number {
  return Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
}

export function meetsFollowerRequirement(
  count: number,
  isAdmin: boolean,
  minFollowers: number = REQUIRED_FOLLOWERS,
): boolean {
  return isAdmin || count >= minFollowers;
}

export function meetsCreatorSubscriptionFollowerRequirement(
  count: number,
  isAdmin: boolean,
): boolean {
  return meetsFollowerRequirement(count, isAdmin, CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS);
}

/**
 * Fetches follower count via `follower_count` RPC, falling back to counting rows
 * in `follows` by handle.
 */
export async function fetchFollowerCount(
  uid?: string | null,
  handle?: string | null,
): Promise<number> {
  const cleanHandle = (handle ?? "").trim().replace(/^@+/, "");
  let raw = 0;
  let loaded = false;

  if (uid && typeof supabase?.rpc === "function") {
    try {
      const { data, error } = await supabase.rpc("follower_count", { _user_id: uid });
      if (!error && data != null) {
        raw = Number(data) || 0;
        loaded = true;
      }
    } catch {
      /* fallback below */
    }
  }

  if (!loaded && cleanHandle && typeof supabase?.from === "function") {
    try {
      const { count, error } = await supabase
        .from("follows")
        .select("id", { count: "exact", head: true })
        .eq("following_username", cleanHandle);
      if (!error && count != null) {
        raw = Number(count) || 0;
      }
    } catch {
      /* ignore offline / test client errors */
    }
  }

  return normalizeFollowerCount(raw);
}

/** Standalone follower-count hook (does not require QueryClientProvider or AuthProvider). */
export function useFollowerCount(
  uid?: string | null,
  handle?: string | null,
): { count: number; loading: boolean } {
  const [rawCount, setRawCount] = useState(0);
  const [loading, setLoading] = useState(Boolean(uid || handle));

  useEffect(() => {
    let alive = true;
    if (!uid && !handle) {
      setRawCount(0);
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchFollowerCount(uid, handle)
      .then((next) => {
        if (!alive) return;
        setRawCount(next);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [uid, handle]);

  return {
    count: normalizeFollowerCount(rawCount),
    loading,
  };
}

export function useFollowerRequirement(minFollowers: number = REQUIRED_FOLLOWERS) {
  const auth = useAuth();
  const uid = auth.user?.id ?? null;
  const handle = auth.handle ?? auth.profile?.username ?? null;
  const q = useQuery({
    queryKey: ["follower-count", uid, handle],
    enabled: Boolean(uid || handle),
    queryFn: () => fetchFollowerCount(uid, handle),
  });
  const count = normalizeFollowerCount(q.data ?? 0);
  return {
    count,
    loading: q.isPending,
    met: meetsFollowerRequirement(count, auth.isAdmin, minFollowers),
  };
}

export function useCreatorSubscriptionFollowerRequirement() {
  return useFollowerRequirement(CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS);
}

export function followerRequirementText(
  count: number,
  minFollowers: number = REQUIRED_FOLLOWERS,
): string {
  return `You need ${minFollowers.toLocaleString()} followers for this. You have ${count.toLocaleString()}.`;
}

export function creatorSubscriptionFollowerRequirementText(count: number): string {
  return followerRequirementText(count, CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS);
}

export function marketplaceFollowerRequirementText(count: number): string {
  return followerRequirementText(count, MARKETPLACE_REQUIRED_FOLLOWERS);
}
