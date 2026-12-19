import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { persistServerAppSubscription } from "@/lib/appSubscription.server";
import { applyOwnerFollowerFloor } from "@/lib/followerRequirement";
import { meetsPlanFollowerRequirement, planById } from "@/lib/plans";

export type ClaimFreeSubscriptionResult =
  | {
      ok: true;
      planId: string;
      followerCount: number;
      requiredFollowers: number;
    }
  | {
      ok: false;
      insufficientFollowers?: boolean;
      followerCount?: number;
      requiredFollowers?: number;
      message: string;
    };

/**
 * Unlocks a free Coolerup subscription (Plus: 100 followers, Pro: 200 followers,
 * VIP: 300 followers) on the authenticated Supabase account after checking the
 * user's server follower count, owner baseline, or admin role.
 */
export const claimFreeSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { planId: string }) => {
    if (!d?.planId || typeof d.planId !== "string") {
      throw new Error("Choose a valid subscription plan.");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<ClaimFreeSubscriptionResult> => {
    const plan = planById(data.planId);
    if (!plan || plan.id === "all") {
      return { ok: false, message: "Choose a valid subscription plan." };
    }
    if (plan.price > 0) {
      return {
        ok: false,
        message:
          "4K Ultra HD ($1.99/mo) and 8K Ultra HD ($2.99/mo) are paid plans — subscribe in Plans.",
      };
    }

    const hasServerSupabase = Boolean(
      process.env["SUPABASE_SERVICE_ROLE_KEY"] && process.env["SUPABASE_URL"],
    );
    const dbClient = hasServerSupabase
      ? (await import("@/integrations/supabase/client.server")).supabaseAdmin
      : context.supabase;
    const admin = dbClient as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => {
            maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
            eq: (
              col2: string,
              val2: unknown,
            ) => {
              maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: unknown }>;
            };
          };
        };
      };
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message?: string } | null }>;
    };

    const [{ data: profile }, { data: adminRole }, { data: rawCount }] = await Promise.all([
      admin.from("profiles").select("handle").eq("id", context.userId).maybeSingle(),
      admin
        .from("user_roles")
        .select("role")
        .eq("user_id", context.userId)
        .eq("role", "admin")
        .maybeSingle(),
      admin.rpc("follower_count", { _user_id: context.userId }),
    ]);

    const handle = typeof profile?.["handle"] === "string" ? profile["handle"] : null;
    const isAdmin = Boolean(adminRole);
    const followerCount = applyOwnerFollowerFloor(handle, Number(rawCount ?? 0));

    if (!meetsPlanFollowerRequirement(plan.id, followerCount, isAdmin, handle)) {
      return {
        ok: false,
        insufficientFollowers: true,
        followerCount,
        requiredFollowers: plan.requiredFollowers,
        message: `You need ${plan.requiredFollowers.toLocaleString()} followers to unlock ${plan.label}. You have ${followerCount.toLocaleString()}.`,
      };
    }

    await persistServerAppSubscription({
      userId: context.userId,
      planId: plan.id,
      planName: plan.label,
      status: "active",
      expiresAt: null,
      autoRenew: false,
      source: "free",
      billing: "monthly",
      client: dbClient,
    });

    return {
      ok: true,
      planId: plan.id,
      followerCount,
      requiredFollowers: plan.requiredFollowers,
    };
  });
