import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Followers needed to request verification or turn on creator subscriptions (enforced in the database too). */
export const REQUIRED_FOLLOWERS = 10_000;

export function meetsFollowerRequirement(count: number, isAdmin: boolean): boolean {
  return isAdmin || count >= REQUIRED_FOLLOWERS;
}

export function useFollowerRequirement() {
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
  return { count, loading: q.isPending, met: meetsFollowerRequirement(count, auth.isAdmin) };
}

export function followerRequirementText(count: number): string {
  return `You need ${REQUIRED_FOLLOWERS.toLocaleString()} followers for this. You have ${count.toLocaleString()}.`;
}
