import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Canonical owner handle that starts with over 10k followers. */
export const OWNER_HANDLE = "drewmclawhorn3";

/** Baseline followers (>10k) for @drewmclawhorn3. */
export const OWNER_SEEDED_FOLLOWERS = 10_250;

/** Followers needed to request account verification (enforced in the database too). */
export const REQUIRED_FOLLOWERS = 10_000;

/** Followers needed to turn on Creator subscriptions (enforced in the database too). */
export const CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS = 500;

export function isOwnerHandle(handle?: string | null): boolean {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase() === OWNER_HANDLE;
}

export function applyOwnerFollowerFloor(handle: string | null | undefined, count: number): number {
  const safe = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  return isOwnerHandle(handle) ? Math.max(OWNER_SEEDED_FOLLOWERS, safe) : safe;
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

export function useFollowerRequirement(minFollowers: number = REQUIRED_FOLLOWERS) {
  const auth = useAuth();
  const uid = auth.user?.id ?? null;
  const q = useQuery({
    queryKey: ["follower-count", uid],
    enabled: Boolean(uid),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("follower_count", { _user_id: uid as string });
      if (error) throw error;
      return data ?? 0;
    },
  });
  const count = applyOwnerFollowerFloor(auth.handle ?? auth.profile?.username, q.data ?? 0);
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
