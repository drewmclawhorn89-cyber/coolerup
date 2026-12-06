/**
 * Christmas Day VIP drop — the client half.
 *
 * Everyone gets one month of VIP on Dec 25. Nobody types anything: this module
 * claims the grant for the signed-in account as soon as the app loads inside
 * the window, then refreshes the subscription so the perks switch on.
 *
 * The database is the source of truth. `claim_christmas_vip()` decides whether
 * the window is open and whether this account already has the month, and it is
 * idempotent — so this can fire on every load, on every device, without ever
 * stacking a second month. The date check here exists only so the app does not
 * bother calling the RPC for eleven months of the year.
 *
 * Keep this file free of React APIs at module scope so it can be imported from
 * anywhere. The hook lives at the bottom.
 */
import { useEffect, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { loadAccountSubscription } from "@/lib/accountSubscriptions";
import { applyCodeSubscription } from "@/lib/subscriptions";

/** The code the database seeds for this drop. */
export const CHRISTMAS_VIP_CODE = "CHRISTMAS-VIP-2026";

/** Month is 0-indexed, matching `Date#getMonth()`. Dec = 11. */
export const CHRISTMAS_VIP_MONTH = 11;
export const CHRISTMAS_VIP_DAY = 25;

/**
 * The claim window runs Dec 25 00:00 UTC -> Dec 27 00:00 UTC.
 *
 * Two days rather than one so the whole of the 25th is covered in every
 * timezone. The month itself always runs from the moment an account claims it,
 * so nobody loses time by being asleep at midnight UTC.
 */
export function christmasVipWindow(year: number): { opensAt: Date; closesAt: Date } {
  return {
    opensAt: new Date(Date.UTC(year, CHRISTMAS_VIP_MONTH, CHRISTMAS_VIP_DAY, 0, 0, 0, 0)),
    closesAt: new Date(Date.UTC(year, CHRISTMAS_VIP_MONTH, CHRISTMAS_VIP_DAY + 2, 0, 0, 0, 0)),
  };
}

/** The year whose drop is currently open, or null when the window is shut. */
export function christmasVipOpenYear(now: Date = new Date()): number | null {
  const year = now.getUTCFullYear();
  // A window never straddles New Year, so only this year's needs checking.
  const { opensAt, closesAt } = christmasVipWindow(year);
  const t = now.getTime();
  return t >= opensAt.getTime() && t < closesAt.getTime() ? year : null;
}

/** True while the app should try to hand out the free month. */
export function isChristmasVipWindow(now: Date = new Date()): boolean {
  return christmasVipOpenYear(now) !== null;
}

/**
 * True once the drop is over for the year — used to stop showing the promo
 * banner while still letting an already-claimed month run out.
 */
export function isChristmasVipOver(now: Date = new Date()): boolean {
  const { closesAt } = christmasVipWindow(now.getUTCFullYear());
  return now.getTime() >= closesAt.getTime();
}

export type ChristmasVipClaim = {
  ok: boolean;
  alreadyClaimed: boolean;
  endsAt: string | null;
  months: number;
  planId: string;
};

type ClaimRow = {
  ok?: boolean;
  error?: string;
  already_claimed?: boolean;
  plan?: string;
  months?: number;
  ends_at?: string | null;
};

/** `premium` is the code tier that maps to the app's `vip` plan. */
function planIdFor(codePlan: string | undefined): string {
  return codePlan === "basic" ? "plus" : codePlan === "pro" ? "pro" : "vip";
}

/**
 * Claim the free month for the signed-in account.
 *
 * Returns `null` when there is nothing to do (window shut, signed out, or the
 * RPC is unavailable) so callers can stay quiet instead of toasting an error at
 * someone who simply opened the app in March.
 */
export async function claimChristmasVip(
  handle?: string | null,
  now: Date = new Date(),
): Promise<ChristmasVipClaim | null> {
  if (!handle) return null;
  if (!isChristmasVipWindow(now)) return null;

  let data: unknown;
  try {
    const call = supabase.rpc.bind(supabase) as unknown as (
      fn: string,
    ) => Promise<{ data: unknown; error: { message?: string } | null }>;
    const res = await call("claim_christmas_vip");
    if (res.error) return null;
    data = res.data;
  } catch {
    return null;
  }

  const row = (data ?? {}) as ClaimRow;
  if (!row.ok) return null;

  const planId = planIdFor(row.plan);
  const months = Number(row.months ?? 1);
  const endsAt = row.ends_at ?? null;

  // Write the grant locally so the perks unlock without waiting for a refetch.
  try {
    applyCodeSubscription(handle, {
      planId,
      code: CHRISTMAS_VIP_CODE,
      months,
      endsAt,
    });
  } catch {
    /* storage can be blocked; the account refresh below still applies it */
  }

  return {
    ok: true,
    alreadyClaimed: row.already_claimed === true,
    endsAt,
    months,
    planId,
  };
}

/**
 * React binding: claims the month once per app load and refreshes the account
 * subscription when a grant actually lands.
 *
 * Runs at most once per mount and never retries in a loop, so a signed-out
 * visitor or a blocked RPC cannot cause a request storm.
 */
export function useChristmasVipAutoClaim(
  handle?: string | null,
  userId?: string | null,
): ChristmasVipClaim | null {
  const [claim, setClaim] = useState<ChristmasVipClaim | null>(null);

  useEffect(() => {
    if (!handle || !userId) return;
    if (!isChristmasVipWindow()) return;

    let cancelled = false;
    void claimChristmasVip(handle).then((result) => {
      if (cancelled || !result) return;
      setClaim(result);
      // Pull the merged account view (code grants included) so the badge and
      // every perk gate agree with what the database just wrote.
      if (!result.alreadyClaimed) {
        void loadAccountSubscription(userId, handle);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [handle, userId]);

  return claim;
}
