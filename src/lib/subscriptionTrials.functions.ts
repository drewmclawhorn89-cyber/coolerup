import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PLANS } from "@/lib/plans";
import { TRIAL_MS } from "@/lib/trial";

export type AccountTrial = {
  planId: string;
  startedAt: string;
  endsAt: string;
};

type TrialResult = { ok: true; trial: AccountTrial } | { ok: false; error: string };

/** Start one 365-day trial per account and plan, or return the original window. */
export const startSubscriptionTrial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string }) => input)
  .handler(async ({ data, context }): Promise<TrialResult> => {
    if (!PLANS.some((plan) => plan.id === data.planId)) {
      return { ok: false, error: "Choose a valid plan." };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const readExisting = async (): Promise<AccountTrial | null> => {
      const { data: row } = await supabaseAdmin
        .from("subscription_trials")
        .select("plan_id, started_at, expires_at")
        .eq("user_id", context.userId)
        .eq("plan_id", data.planId)
        .maybeSingle();
      return row
        ? { planId: row.plan_id, startedAt: row.started_at, endsAt: row.expires_at }
        : null;
    };

    const existing = await readExisting();
    if (existing) return { ok: true, trial: existing };

    const startedAt = new Date();
    const trial: AccountTrial = {
      planId: data.planId,
      startedAt: startedAt.toISOString(),
      endsAt: new Date(startedAt.getTime() + TRIAL_MS).toISOString(),
    };
    const { error } = await supabaseAdmin.from("subscription_trials").insert({
      user_id: context.userId,
      plan_id: trial.planId,
      started_at: trial.startedAt,
      expires_at: trial.endsAt,
    });

    // A double tap can race the first insert; the unique account/plan row wins.
    if (error?.code === "23505") {
      const original = await readExisting();
      if (original) return { ok: true, trial: original };
    }
    if (error) return { ok: false, error: "Couldn't start your free trial. Try again." };
    return { ok: true, trial };
  });
