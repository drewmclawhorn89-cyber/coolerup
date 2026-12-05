import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type PlanBadge = "plus" | "pro" | "vip";

/** Public badge only; plan dates, payment state and account rows stay private. */
export function planBadgeOptions(username: string) {
  const handle = username.trim().toLowerCase();
  return queryOptions({
    queryKey: ["profile-plan-badge", handle],
    staleTime: 60_000,
    queryFn: async (): Promise<PlanBadge | null> => {
      if (!handle) return null;
      const { data, error } = await supabase.rpc("profile_plan_badge", { _handle: handle });
      if (error || (data !== "plus" && data !== "pro" && data !== "vip")) return null;
      return data;
    },
  });
}
