import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  COIN_PACKS,
  MIN_CASHOUT_DIAMONDS,
  centsFromDiamonds,
  coinsFromDiamonds,
  packById,
} from "@/lib/coins";
import {
  DEFAULT_VENMO_RECIPIENT,
  amountString,
  buildVenmoNote,
  makeReferenceCode,
  normalizeVenmoHandle,
  venmoAppUrl,
  venmoPayUrl,
} from "@/lib/venmo";
import { chargeGooglePayToken } from "@/lib/googlepay.server";

/**
 * Coin purchasing (Venmo + Google Pay only, no Stripe) and streamer cashouts.
 *
 * Prices and coin counts always come from the server-side catalogue, never
 * from the client.
 */

/* -------------------------------------------------------------------------- */
/*  Status                                                                    */
/* -------------------------------------------------------------------------- */

export type CoinPaymentStatus = {
  venmoConfigured: boolean;
  venmoRecipient: string | null;
  packs: { id: string; coins: number; cents: number; label: string; badge?: string }[];
};

function venmoRecipient(): string | null {
  return (
    normalizeVenmoHandle(process.env["VENMO_RECIPIENT"]) ??
    normalizeVenmoHandle(DEFAULT_VENMO_RECIPIENT)
  );
}

export const coinPaymentStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<CoinPaymentStatus> => ({
    venmoConfigured: Boolean(venmoRecipient()),
    venmoRecipient: venmoRecipient(),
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as {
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
/*  Buy coins with Venmo                                                      */
/* -------------------------------------------------------------------------- */

export type VenmoOrderRow = {
  id: string;
  pack_id: string;
  coins: number;
  amount_cents: number;
  reference_code: string;
  status: string;
  payer_handle: string | null;
  venmo_note: string | null;
  admin_note: string | null;
  created_at: string;
  updated_at: string;
};

export type AdminVenmoOrder = VenmoOrderRow & {
  user_id: string;
  username: string | null;
  reviewed_at: string | null;
};

export type CoinVenmoOrderResult =
  | {
      ok: true;
      orderId: string;
      referenceCode: string;
      amountCents: number;
      amountUsd: string;
      note: string;
      recipient: string;
      venmoUrl: string;
      appUrl: string;
    }
  | { ok: false; message: string };

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/**
 * Start a Venmo order. The price always comes from the server-side catalogue,
 * never from the client, and the reference code is generated here so two buyers
 * can never share one.
 */
export const createCoinVenmoOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { packId: string }) => {
    if (!d?.packId || typeof d.packId !== "string") throw new Error("Choose a coin pack");
    return d;
  })
  .handler(async ({ data, context }): Promise<CoinVenmoOrderResult> => {
    const recipient = venmoRecipient();
    if (!recipient) {
      return {
        ok: false,
        message: "Payments are unavailable right now",
      };
    }

    const pack = packById(data.packId);
    if (!pack) return { ok: false, message: "That coin pack isn't available" };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let created: { id: string; reference_code: string } | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
      const referenceCode = makeReferenceCode();
      const { data: row, error } = await supabaseAdmin
        .from("coin_venmo_orders")
        .insert({
          user_id: context.userId,
          pack_id: pack.id,
          coins: pack.coins,
          amount_cents: pack.cents,
          reference_code: referenceCode,
          status: "awaiting_payment",
        })
        .select("id, reference_code")
        .single();

      if (!error && row) {
        created = row;
        break;
      }
      if (error && error.code !== "23505") {
        return { ok: false, message: "Couldn't start that order. Try again." };
      }
    }

    if (!created) return { ok: false, message: "Couldn't start that order. Try again." };

    const link = { handle: recipient, cents: pack.cents, referenceCode: created.reference_code };

    return {
      ok: true,
      orderId: created.id,
      referenceCode: created.reference_code,
      amountCents: pack.cents,
      amountUsd: amountString(pack.cents),
      note: buildVenmoNote(created.reference_code),
      recipient,
      venmoUrl: venmoPayUrl(link),
      appUrl: venmoAppUrl(link),
    };
  });

export type VenmoSubmitResult = { ok: true; status: string } | { ok: false; message: string };

/** The buyer says "I sent it" — moves the order into the admin review queue. */
export const submitCoinVenmoPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { orderId: string; payerHandle: string; venmoNote?: string }) => {
    if (!d?.orderId || typeof d.orderId !== "string") throw new Error("Missing order");
    if (!d?.payerHandle || typeof d.payerHandle !== "string") {
      throw new Error("Enter the Venmo username you paid from");
    }
    return d;
  })
  .handler(async ({ data, context }): Promise<VenmoSubmitResult> => {
    const note = data.venmoNote?.trim();
    const { data: result, error } = await context.supabase.rpc("submit_coin_venmo_payment", {
      _order_id: data.orderId,
      _payer_handle: data.payerHandle,
      _venmo_note: (note ? note : null) as string,
    });

    if (error) return { ok: false, message: error.message };

    const row = (result ?? {}) as { ok?: boolean; error?: string; status?: string };
    if (!row.ok) return { ok: false, message: row.error ?? "Couldn't record that payment" };
    return { ok: true, status: String(row.status ?? "submitted") };
  });

/** My own orders, newest first, so the recharge page can show status. */
export const myCoinVenmoOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<VenmoOrderRow[]> => {
    const { data, error } = await context.supabase.rpc("my_coin_venmo_orders");
    if (error) return [];
    return asArray<VenmoOrderRow>(data);
  });

/* -------------------------------------------------------------------------- */
/*  Admin: review Venmo orders                                                */
/* -------------------------------------------------------------------------- */

export const adminCoinVenmoOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminVenmoOrder[]> => {
    const { data, error } = await context.supabase.rpc("admin_coin_venmo_orders", { _limit: 200 });
    if (error) throw new Error(error.message);
    return asArray<AdminVenmoOrder>(data);
  });

export type VenmoReviewResult =
  | { ok: true; coins: number; balance: number; alreadyPaid: boolean }
  | { ok: false; message: string };

export const adminReviewCoinVenmoOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { orderId: string; action: "approve" | "reject"; note?: string }) => {
    if (!d?.orderId || typeof d.orderId !== "string") throw new Error("Missing order");
    if (d.action !== "approve" && d.action !== "reject") throw new Error("Unknown action");
    return d;
  })
  .handler(async ({ data, context }): Promise<VenmoReviewResult> => {
    const note = data.note?.trim();
    const { data: result, error } = await context.supabase.rpc("admin_review_coin_venmo_order", {
      _order_id: data.orderId,
      _action: data.action,
      _note: (note ? note : null) as string,
    });

    if (error) return { ok: false, message: error.message };

    const row = (result ?? {}) as {
      ok?: boolean;
      error?: string;
      coins?: number;
      balance?: number;
      alreadyPaid?: boolean;
    };
    if (!row.ok) return { ok: false, message: row.error ?? "Couldn't review that order" };

    return {
      ok: true,
      coins: Number(row.coins ?? 0),
      balance: Number(row.balance ?? 0),
      alreadyPaid: Boolean(row.alreadyPaid),
    };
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

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: wallet } = await supabaseAdmin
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

    const { data: claimed } = await supabaseAdmin
      .from("user_coins")
      .update({ diamonds: available - data.diamonds, updated_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .eq("diamonds", available)
      .select("user_id");

    if (!claimed || claimed.length === 0) {
      return { ok: false, message: "That balance just changed. Try again." };
    }

    const { error } = await supabaseAdmin.from("coin_cashouts").insert({
      user_id: context.userId,
      diamonds: data.diamonds,
      coins,
      amount_cents: cents,
      status: "pending",
    });

    if (error) {
      await supabaseAdmin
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
