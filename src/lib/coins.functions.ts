import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  COIN_PACKS,
  MIN_CASHOUT_DIAMONDS,
  centsFromDiamonds,
  coinsFromDiamonds,
  packById,
} from "@/lib/coins";
import { chargeGooglePayToken } from "@/lib/googlepay.server";
import { stripeServerConfigured } from "@/lib/stripe.server";

/**
 * Coin purchasing (Stripe card + Google Pay) and streamer cashouts.
 *
 * Prices and coin counts always come from the server-side catalogue, never
 * from the client.
 */

/* -------------------------------------------------------------------------- */
/*  Status                                                                    */
/* -------------------------------------------------------------------------- */

export type CoinPaymentStatus = {
  stripeConfigured: boolean;
  packs: { id: string; coins: number; cents: number; label: string; badge?: string }[];
};

export const coinPaymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<CoinPaymentStatus> => ({
    stripeConfigured: stripeServerConfigured(),
    packs: COIN_PACKS.map(({ id, coins, cents, label, badge }) => ({
      id,
      coins,
      cents,
      label,
      ...(badge ? { badge } : {}),
    })),
  }));

/* -------------------------------------------------------------------------- */
/*  Google Pay direct charge (fails closed without processor)                 */
/* -------------------------------------------------------------------------- */

export type CoinDirectChargeResult =
  | { ok: true; coins: number; balance: number }
  | {
      ok: false;
      configured: boolean;
      message: string;
    };

export const chargeCoinPackWithToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { packId: string; paymentToken: string }) => {
    if (!d?.packId || typeof d.packId !== "string") throw new Error("Choose a coin pack");
    if (!d?.paymentToken || typeof d.paymentToken !== "string") {
      throw new Error("Missing payment token");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<CoinDirectChargeResult> => {
    const pack = packById(data.packId);
    if (!pack) {
      return { ok: false, configured: false, message: "That coin pack isn't available" };
    }

    const charge = await chargeGooglePayToken({
      token: data.paymentToken,
      amountCents: pack.cents,
      description: `Coolerup ${pack.label} (${pack.coins.toLocaleString()} coins)`,
      reference: `coins:${pack.id}:${context.userId}`,
      idempotencySeed: `${context.userId}:${pack.id}:${data.paymentToken}`,
    });
    if (!charge.ok) {
      return { ok: false, configured: charge.configured, message: charge.message };
    }

    // Coins are only credited after the processor confirms the capture.
    const { hasServerSupabase, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const admin = (hasServerSupabase() ? supabaseAdmin : context.supabase) as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (
            col: string,
            val: unknown,
          ) => { maybeSingle: () => Promise<{ data: { balance?: number | null } | null }> };
        };
        upsert: (
          values: Record<string, unknown>,
          options?: { onConflict?: string },
        ) => Promise<{ error: { message?: string } | null }>;
      };
    };

    const { data: wallet } = await admin
      .from("user_coins")
      .select("balance")
      .eq("user_id", context.userId)
      .maybeSingle();
    const balance = Number(wallet?.balance ?? 0) + pack.coins;

    const { error } = await admin
      .from("user_coins")
      .upsert(
        { user_id: context.userId, balance, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    if (error) {
      return { ok: false, configured: true, message: "Payment did not go through" };
    }

    return { ok: true, coins: pack.coins, balance };
  });

/* -------------------------------------------------------------------------- */
/*  Streamer cashout                                                          */
/* -------------------------------------------------------------------------- */

export type CashoutResult =
  { ok: true; diamonds: number; cents: number } | { ok: false; message: string };

export const requestCashout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { diamonds: number }) => {
    if (!Number.isFinite(d?.diamonds) || d.diamonds <= 0) throw new Error("Choose an amount");
    return { diamonds: Math.floor(d.diamonds) };
  })
  .handler(async ({ data, context }): Promise<CashoutResult> => {
    if (data.diamonds < MIN_CASHOUT_DIAMONDS) {
      return { ok: false, message: `Minimum cashout is ${MIN_CASHOUT_DIAMONDS} diamonds` };
    }

    const { hasServerSupabase, supabaseAdmin } =
      await import("@/integrations/supabase/client.server");
    const adminClient = (hasServerSupabase()
      ? supabaseAdmin
      : context.supabase) as unknown as typeof supabaseAdmin;
    const { data: wallet } = await adminClient
      .from("user_coins")
      .select("diamonds")
      .eq("user_id", context.userId)
      .maybeSingle();

    const available = Number(wallet?.diamonds ?? 0);
    if (available < data.diamonds) {
      return { ok: false, message: "Not enough diamonds yet" };
    }

    const cents = centsFromDiamonds(data.diamonds);
    const coins = coinsFromDiamonds(data.diamonds);

    const { data: claimed } = await adminClient
      .from("user_coins")
      .update({ diamonds: available - data.diamonds, updated_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .eq("diamonds", available)
      .select("user_id");

    if (!claimed || claimed.length === 0) {
      return { ok: false, message: "That balance just changed. Try again." };
    }

    const { error } = await adminClient.from("coin_cashouts").insert({
      user_id: context.userId,
      diamonds: data.diamonds,
      coins,
      amount_cents: cents,
      status: "pending",
    });

    if (error) {
      await adminClient
        .from("user_coins")
        .update({ diamonds: available })
        .eq("user_id", context.userId);
      return { ok: false, message: "Couldn't start that cashout" };
    }

    return { ok: true, diamonds: data.diamonds, cents };
  });

/**
 * Admin-only wallet credit.
 */
export const adminCreditCoins = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { userId: string; coins?: number; diamonds?: number; reason?: string }) => {
    if (!input?.userId || typeof input.userId !== "string") throw new Error("Pick a user.");
    const coins = Math.trunc(Number(input.coins ?? 0));
    const diamonds = Math.trunc(Number(input.diamonds ?? 0));
    if (!Number.isFinite(coins) || !Number.isFinite(diamonds)) throw new Error("Invalid amount.");
    if (coins === 0 && diamonds === 0) throw new Error("Enter an amount to credit.");
    if (coins < 0 || diamonds < 0) throw new Error("Amounts must be positive.");
    return { userId: input.userId, coins, diamonds, reason: (input.reason ?? "").slice(0, 500) };
  })
  .handler(async ({ data, context }) => {
    const { data: profile } = await context.supabase
      .from("profiles")
      .select("is_admin")
      .eq("id", context.userId)
      .maybeSingle();
    if (!profile?.is_admin) throw new Error("Admins only.");

    const rpc = context.supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message?: string } | null }>;
    const { data: row, error } = await rpc("admin_credit_coins", {
      _user_id: data.userId,
      _coins: data.coins,
      _diamonds: data.diamonds,
      _reason: data.reason || null,
    });
    if (error) throw new Error(error.message ?? "Couldn't credit that wallet.");
    const credited = row as { balance?: number | null; diamonds?: number | null } | null;
    return {
      ok: true as const,
      balance: credited?.balance ?? null,
      diamonds: credited?.diamonds ?? null,
    };
  });
