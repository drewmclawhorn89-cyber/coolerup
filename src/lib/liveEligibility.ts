import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { videoOwnerFilter } from "@/lib/profile";
import { untypedDb } from "@/lib/untypedDb";

/** Minimum total likes received on videos required to Go LIVE. */
export const GO_LIVE_MIN_LIKES = 20_000;

export type GoLiveEligibility = {
  allowed: boolean;
  likesReceived: number;
  requiredLikes: number;
  remainingLikes: number;
  loading: boolean;
};

export function isGoLiveEligible(likesReceived: number): boolean {
  return Number.isFinite(likesReceived) && likesReceived >= GO_LIVE_MIN_LIKES;
}

export function goLiveGateMessage(
  eligibility: Pick<GoLiveEligibility, "likesReceived" | "requiredLikes">,
): string {
  const likes = Math.max(0, Math.floor(eligibility.likesReceived || 0)).toLocaleString();
  const req = (eligibility.requiredLikes || GO_LIVE_MIN_LIKES).toLocaleString();
  return `You need ${req} likes to go live (${likes} / ${req} likes).`;
}

async function fetchLikesFallback(userId: string, username?: string | null): Promise<number> {
  const PAGE = 1000;
  let total = 0;
  const cleanHandle = username?.trim().replace(/^@/, "") || "";
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from("videos")
      .select("likes_count")
      .neq("hidden", true)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    query = cleanHandle
      ? query.or(videoOwnerFilter(userId, cleanHandle))
      : query.eq("user_id", userId);
    const { data, error } = await query;
    if (error) throw error;
    const rows = (data ?? []) as { likes_count: number | null }[];
    total += rows.reduce((sum, row) => sum + Math.max(0, Number(row.likes_count ?? 0) || 0), 0);
    if (rows.length < PAGE) break;
  }
  return total;
}

export async function fetchGoLiveEligibility(
  userId?: string | null,
  username?: string | null,
): Promise<Omit<GoLiveEligibility, "loading">> {
  if (!userId) {
    return {
      allowed: false,
      likesReceived: 0,
      requiredLikes: GO_LIVE_MIN_LIKES,
      remainingLikes: GO_LIVE_MIN_LIKES,
    };
  }

  try {
    const { data, error } = await untypedDb.rpc("get_go_live_eligibility");
    if (!error && data && typeof data === "object") {
      const row = data as Record<string, unknown>;
      if (row["ok"] === true) {
        const likes = Math.max(0, Math.floor(Number(row["likes_received"] ?? 0) || 0));
        const allowed = isGoLiveEligible(likes);
        return {
          allowed,
          likesReceived: likes,
          requiredLikes: GO_LIVE_MIN_LIKES,
          remainingLikes: Math.max(0, GO_LIVE_MIN_LIKES - likes),
        };
      }
    }
  } catch {
    // Fall back to direct query if the RPC migration hasn't been applied yet.
  }

  try {
    const likes = await fetchLikesFallback(userId, username);
    return {
      allowed: isGoLiveEligible(likes),
      likesReceived: likes,
      requiredLikes: GO_LIVE_MIN_LIKES,
      remainingLikes: Math.max(0, GO_LIVE_MIN_LIKES - likes),
    };
  } catch {
    // Fail closed so a broken check cannot bypass the 20k requirement.
    return {
      allowed: false,
      likesReceived: 0,
      requiredLikes: GO_LIVE_MIN_LIKES,
      remainingLikes: GO_LIVE_MIN_LIKES,
    };
  }
}

export function useGoLiveEligibility(
  userId?: string | null,
  username?: string | null,
): GoLiveEligibility & { refresh: () => Promise<void> } {
  const [state, setState] = useState<GoLiveEligibility>(() => ({
    allowed: false,
    likesReceived: 0,
    requiredLikes: GO_LIVE_MIN_LIKES,
    remainingLikes: GO_LIVE_MIN_LIKES,
    loading: Boolean(userId),
  }));

  const refresh = useCallback(async () => {
    if (!userId) {
      setState({
        allowed: false,
        likesReceived: 0,
        requiredLikes: GO_LIVE_MIN_LIKES,
        remainingLikes: GO_LIVE_MIN_LIKES,
        loading: false,
      });
      return;
    }
    setState((prev) => ({ ...prev, loading: true }));
    const next = await fetchGoLiveEligibility(userId, username);
    setState({ ...next, loading: false });
  }, [userId, username]);

  useEffect(() => {
    let alive = true;
    if (!userId) {
      setState({
        allowed: false,
        likesReceived: 0,
        requiredLikes: GO_LIVE_MIN_LIKES,
        remainingLikes: GO_LIVE_MIN_LIKES,
        loading: false,
      });
      return;
    }
    setState((prev) => ({ ...prev, loading: true }));
    void fetchGoLiveEligibility(userId, username).then((next) => {
      if (alive) setState({ ...next, loading: false });
    });
    return () => {
      alive = false;
    };
  }, [userId, username]);

  return { ...state, refresh };
}
