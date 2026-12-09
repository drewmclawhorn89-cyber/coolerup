import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Followers needed to request account verification (enforced in the database too). */
export const REQUIRED_FOLLOWERS = 10_000;

/** Followers needed to turn on Creator subscriptions (enforced in the database too). */
export const CREATOR_SUBSCRIPTION_REQUIRED_FOLLOWERS = 500;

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
  const count = q.data ?? 0;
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
