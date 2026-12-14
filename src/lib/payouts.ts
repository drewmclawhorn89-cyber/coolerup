/**
 * Wallet, earnings and payouts.
 *
 * Everything money-related lives here so the UI never does its own arithmetic:
 * the database decides what a creator has earned, this file only formats it and
 * asks for a payout.
 *
 * MONEY RULES
 *   100 coins  = 50 diamonds = $0.50   ->  1 diamond = $0.01
 *   1 diamond  = 2 coins (for Diamond -> Coin exchange)
 *   Cashout minimum is $1.00; daily limit is $1,000.00.
 *   Cashable = real_balance + diamonds x $0.01.
 *
 * A creator's cashable money is deliberately separate from the coin wallet:
 * coins are for gifting inside the app, this is USD you can withdraw.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { normalizeVenmoHandle } from "@/lib/venmo";

/** Dollars one diamond is worth. */
export const DIAMOND_VALUE_USD = 0.01;
/** Coins received per 1 diamond when exchanging diamonds for coins. */
export const COINS_PER_DIAMOND_EXCHANGE = 2;
/** Smallest cashout ($1.00). */
export const MIN_PAYOUT = 1;
/** Daily withdrawal limit in USD (TikTok-style 24h cap). */
export const DAILY_PAYOUT_LIMIT = 1000;
/** Diamonds needed to reach the minimum on diamonds alone. */
export const MIN_PAYOUT_DIAMONDS = Math.round(MIN_PAYOUT / DIAMOND_VALUE_USD);

export type PayoutMethod = "venmo" | "paypal" | "stripe";

export const PAYOUT_METHODS: { id: PayoutMethod; label: string; hint: string; eta: string }[] = [
  {
    id: "stripe",
    label: "Bank / Debit (Stripe)",
    hint: "Direct deposit via Stripe",
    eta: "1–3 business days",
  },
  { id: "paypal", label: "PayPal", hint: "you@example.com", eta: "Usually within 24h" },
  { id: "venmo", label: "Venmo", hint: "@your-venmo", eta: "Usually same day" },
];

export type Wallet = {
  diamonds: number;
  realBalance: number;
  totalEarned: number;
  coins: number;
  cashable: number;
  /** The creator's saved Venmo username, if they set one. */
  venmoHandle: string | null;
  paypalEmail: string | null;
  stripeConnectAccountId: string | null;
  stripePayoutsEnabled: boolean;
  defaultPayoutMethod: PayoutMethod;
  taxInfoSubmitted: boolean;
  todayWithdrawn: number;
  pendingPayouts: number;
  dailyLimit: number;
};

export type EarningsSummary = {
  giftDiamonds: number;
  giftUsd: number;
  creatorFundUsd: number;
  followerRewardUsd: number;
  diamonds: number;
  realBalance: number;
  totalEarned: number;
  cashable: number;
};

export type GiftEarning = {
  id: string;
  giftId: string;
  diamonds: number;
  amount: number;
  createdAt: string;
  giftType: string;
  /** Same as `giftType`; the `gift_claims.gift` column. */
  gift: string;
  coins: number;
  quantity: number;
  liveId: string;
  senderUsername: string | null;
  senderDisplayName: string | null;
  senderAvatarUrl: string | null;
};

export type PayoutRow = {
  id: string;
  amount: number;
  diamonds: number;
  method: PayoutMethod;
  destination: string | null;
  status: "pending" | "paid" | "rejected";
  requestedAt: string;
  paidAt: string | null;
  refundedAt?: string | null;
  stripeTransferId?: string | null;
  note: string | null;
};

export type DiamondExchangeRow = {
  id: string;
  diamonds: number;
  coins: number;
  createdAt: string;
};

export type AdminPayoutRow = PayoutRow & {
  userId: string;
  /** The creator's saved Venmo handle, used when the request has none. */
  venmoHandle: string | null;
  paypalEmail: string | null;
  stripeConnectAccountId: string | null;
  stripePayoutsEnabled: boolean;
  taxInfoSubmitted: boolean;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  currentDiamonds: number;
  currentRealBalance: number;
  totalEarned: number;
  totalViews: number;
};

export type PayoutStats = {
  pendingCount: number;
  paidCount: number;
  requestedAmount: number;
  paidAmount: number;
};

/** `1` -> `"$1.00"`, `12.5` -> `"$12.50"`. Safe on null/garbage. */
export function formatUsd(value: number | null | undefined): string {
  const n = Number(value);
  const safe = Number.isFinite(n) ? Math.max(0, n) : 0;
  return `$${safe.toFixed(2)}`;
}

/** `1234` -> `"1,234"`. Safe on null/garbage. */
export function formatDiamonds(value: number | null | undefined): string {
  const n = Number(value);
  const safe = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  return safe.toLocaleString("en-US");
}

/** Diamonds plus real balance, in dollars. */
export function cashableBalance(
  diamonds: number | null | undefined,
  realBalance: number | null | undefined,
): number {
  const d = Number(diamonds);
  const r = Number(realBalance);
  const safeD = Number.isFinite(d) ? Math.max(0, Math.floor(d)) : 0;
  const safeR = Number.isFinite(r) ? Math.max(0, r) : 0;
  return Math.round((safeR + safeD * DIAMOND_VALUE_USD) * 100) / 100;
}

/** True once the creator has at least $1.00 of cashable balance. */
export function canRequestPayout(cashable: number | null | undefined): boolean {
  const n = Number(cashable);
  return Number.isFinite(n) && n >= MIN_PAYOUT;
}

/** How many more dollars are needed before a cashout is allowed. */
export function amountToPayout(cashable: number | null | undefined): number {
  const n = Number(cashable);
  const safe = Number.isFinite(n) ? Math.max(0, n) : 0;
  return Math.max(0, Math.round((MIN_PAYOUT - safe) * 100) / 100);
}

/** Basic email format check for PayPal payouts. */
export function isValidPayPalEmail(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed);
}

/** Validates a requested withdrawal amount against minimum, balance, and 24h limit. */
export function validateWithdrawalAmount(input: {
  amount: number;
  cashable: number;
  todayWithdrawn?: number;
  dailyLimit?: number;
}): { ok: true; amount: number } | { ok: false; error: string } {
  const limit = input.dailyLimit ?? DAILY_PAYOUT_LIMIT;
  const todayWithdrawn = Math.max(0, Number(input.todayWithdrawn ?? 0) || 0);
  const rounded = Math.round((Number(input.amount) || 0) * 100) / 100;

  if (!Number.isFinite(rounded) || rounded < MIN_PAYOUT) {
    return { ok: false, error: `The minimum cashout is ${formatUsd(MIN_PAYOUT)}` };
  }
  if (rounded > input.cashable + 0.0001) {
    return { ok: false, error: "That's more than your cashable balance" };
  }
  if (todayWithdrawn + rounded > limit + 0.0001) {
    const remainingToday = Math.max(0, Math.round((limit - todayWithdrawn) * 100) / 100);
    return {
      ok: false,
      error: `Daily cashout limit is ${formatUsd(limit)} (${formatUsd(remainingToday)} left today)`,
    };
  }
  return { ok: true, amount: rounded };
}

/** Friendly label for a payout method. */
export function payoutMethodLabel(method: string): string {
  switch (method) {
    case "stripe":
    case "bank":
      return "Bank / Debit (Stripe)";
    case "paypal":
      return "PayPal";
    default:
      return "Venmo";
  }
}

/** Venmo link for a manual payout of a specific amount. */
export function venmoPayoutUrl(handle: string, amount: number): string {
  const recipient = normalizeVenmoHandle(handle) ?? handle.trim().replace(/^@+/, "");
  const params = new URLSearchParams({
    txn: "pay",
    recipients: recipient,
    amount: Number(amount).toFixed(2),
    note: "Coolerup creator payout",
  });
  return `https://venmo.com/?${params.toString()}`;
}

/** Fired whenever the wallet changes, so every mounted balance re-reads it. */
export const WALLET_EVENT = "loop-wallet-changed";

export function notifyWalletChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(WALLET_EVENT));
}

async function rpc<T = Record<string, unknown> | null>(
  name: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(error.message);
  return (data ?? null) as T;
}

const num = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

const bool = (v: unknown): boolean => v === true;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? (v as Record<string, unknown>[]) : [];

function normalizeMethod(raw: unknown): PayoutMethod {
  const s = typeof raw === "string" ? raw.toLowerCase() : "venmo";
  if (s === "paypal") return "paypal";
  if (s === "stripe" || s === "bank") return "stripe";
  return "venmo";
}

const EMPTY_WALLET: Wallet = {
  diamonds: 0,
  realBalance: 0,
  totalEarned: 0,
  coins: 0,
  cashable: 0,
  venmoHandle: null,
  paypalEmail: null,
  stripeConnectAccountId: null,
  stripePayoutsEnabled: false,
  defaultPayoutMethod: "venmo",
  taxInfoSubmitted: false,
  todayWithdrawn: 0,
  pendingPayouts: 0,
  dailyLimit: DAILY_PAYOUT_LIMIT,
};

/** Reads the signed-in user's diamonds, real balance, coin balance, and saved payout settings. */
export async function myWallet(): Promise<Wallet> {
  try {
    const data = obj(await rpc<unknown>("my_wallet"));
    if (data["ok"] === false) return EMPTY_WALLET;
    const diamonds = num(data["diamonds"]);
    const realBalance = num(data["realBalance"]);
    return {
      diamonds,
      realBalance,
      totalEarned: num(data["totalEarned"]),
      coins: num(data["coins"]),
      cashable: num(data["cashable"], cashableBalance(diamonds, realBalance)),
      venmoHandle: str(data["venmoHandle"]),
      paypalEmail: str(data["paypalEmail"]),
      stripeConnectAccountId: str(data["stripeConnectAccountId"]),
      stripePayoutsEnabled: bool(data["stripePayoutsEnabled"]),
      defaultPayoutMethod: normalizeMethod(data["defaultPayoutMethod"]),
      taxInfoSubmitted: bool(data["taxInfoSubmitted"]),
      todayWithdrawn: num(data["todayWithdrawn"]),
      pendingPayouts: num(data["pendingPayouts"]),
      dailyLimit: num(data["dailyLimit"], DAILY_PAYOUT_LIMIT),
    };
  } catch {
    // A missing migration must never break the app.
    return EMPTY_WALLET;
  }
}

const EMPTY_SUMMARY: EarningsSummary = {
  giftDiamonds: 0,
  giftUsd: 0,
  creatorFundUsd: 0,
  followerRewardUsd: 0,
  diamonds: 0,
  realBalance: 0,
  totalEarned: 0,
  cashable: 0,
};

export async function myEarningsSummary(): Promise<EarningsSummary> {
  try {
    const data = obj(await rpc<unknown>("my_earnings_summary"));
    if (data["ok"] === false) return EMPTY_SUMMARY;
    return {
      giftDiamonds: num(data["giftDiamonds"]),
      giftUsd: num(data["giftUsd"]),
      creatorFundUsd: num(data["creatorFundUsd"]),
      followerRewardUsd: num(data["followerRewardUsd"]),
      diamonds: num(data["diamonds"]),
      realBalance: num(data["realBalance"]),
      totalEarned: num(data["totalEarned"]),
      cashable: num(data["cashable"]),
    };
  } catch {
    return EMPTY_SUMMARY;
  }
}

/** Gifts received, newest first. */
export async function myGiftEarnings(limit = 50): Promise<GiftEarning[]> {
  try {
    const data = obj(await rpc<unknown>("my_gift_earnings", { p_limit: limit }));
    return list(data["gifts"]).map((row) => ({
      id: String(row["id"] ?? ""),
      giftId: String(row["gift_id"] ?? ""),
      diamonds: num(row["diamonds"]),
      amount: num(row["amount"]),
      createdAt: String(row["created_at"] ?? ""),
      giftType: String(row["gift_type"] ?? "gift"),
      gift: String(row["gift"] ?? row["gift_type"] ?? "gift"),
      coins: num(row["coins"]),
      quantity: num(row["quantity"], 1),
      liveId: String(row["live_id"] ?? ""),
      senderUsername: str(row["sender_username"]),
      senderDisplayName: str(row["sender_display_name"]),
      senderAvatarUrl: str(row["sender_avatar_url"]),
    }));
  } catch {
    return [];
  }
}

export async function myPayouts(limit = 50): Promise<PayoutRow[]> {
  try {
    const data = obj(await rpc<unknown>("my_payouts", { p_limit: limit }));
    return list(data["payouts"]).map(mapPayout);
  } catch {
    return [];
  }
}

export async function myDiamondExchanges(limit = 30): Promise<DiamondExchangeRow[]> {
  try {
    const data = obj(await rpc<unknown>("my_diamond_exchanges", { p_limit: limit }));
    return list(data["exchanges"]).map((row) => ({
      id: String(row["id"] ?? ""),
      diamonds: num(row["diamonds"]),
      coins: num(row["coins"]),
      createdAt: String(row["created_at"] ?? ""),
    }));
  } catch {
    return [];
  }
}

function mapPayout(row: Record<string, unknown>): PayoutRow {
  const status = String(row["status"] ?? "pending");
  return {
    id: String(row["id"] ?? ""),
    amount: num(row["amount"]),
    diamonds: num(row["diamonds"]),
    method: normalizeMethod(row["method"]),
    destination: str(row["destination"]),
    status: status === "paid" || status === "rejected" ? status : "pending",
    requestedAt: String(row["requested_at"] ?? ""),
    paidAt: str(row["paid_at"]),
    refundedAt: str(row["refunded_at"]),
    stripeTransferId: str(row["stripe_transfer_id"]),
    note: str(row["note"]),
  };
}

/**
 * Asks for a cashout.
 *
 * Every argument is optional: with none, the database pays the creator's whole
 * cashable balance to their saved Venmo handle in one tap. Supports Venmo,
 * PayPal, and Stripe Connect Express bank payouts plus custom withdrawal amounts.
 */
export async function requestPayout(
  input: { amount?: number; method?: PayoutMethod; destination?: string } = {},
): Promise<{
  ok: boolean;
  error?: string;
  amount?: number;
  method?: PayoutMethod;
  destination?: string | null;
}> {
  const method: PayoutMethod = input.method ?? "venmo";
  const raw = input.destination?.trim() ?? "";

  let destination: string | null = null;
  if (raw) {
    if (method === "venmo") {
      destination = normalizeVenmoHandle(raw);
      if (!destination) {
        return { ok: false, error: "That doesn't look like a Venmo username" };
      }
    } else if (method === "paypal") {
      if (!isValidPayPalEmail(raw)) {
        return { ok: false, error: "Enter a valid PayPal email address" };
      }
      destination = raw.toLowerCase();
    } else {
      destination = raw;
    }
  }

  try {
    const data = obj(
      await rpc<unknown>("request_payout", {
        p_amount: input.amount ?? null,
        p_method: method,
        p_destination: destination,
      }),
    );
    if (data["ok"] === false) {
      return { ok: false, error: payoutErrorMessage(String(data["error"] ?? "")) };
    }
    return {
      ok: true,
      amount: num(data["amount"], input.amount ?? 0),
      method: normalizeMethod(data["method"] ?? method),
      destination: str(data["destination"]),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't request a payout" };
  }
}

/** Turns the database's error codes into something a creator can act on. */
function payoutErrorMessage(code: string): string {
  switch (code) {
    case "not_signed_in":
      return "Sign in to cash out";
    case "invalid_method":
      return "Choose a supported payout method";
    case "below_minimum":
      return `The minimum cashout is ${formatUsd(MIN_PAYOUT)}`;
    case "insufficient_balance":
      return "That's more than your cashable balance";
    case "daily_limit_exceeded":
      return `Daily withdrawal limit is ${formatUsd(DAILY_PAYOUT_LIMIT)}`;
    case "venmo_handle_required":
      return "Add your Venmo username first";
    case "paypal_email_required":
      return "Add your PayPal email first";
    case "invalid_paypal_email":
      return "Enter a valid PayPal email address";
    case "stripe_account_required":
      return "Connect your bank or debit card first";
    default:
      return code || "Couldn't request a payout";
  }
}

/** Saves the creator's own Venmo handle so cashouts go to their account. */
export async function setMyVenmoHandle(
  handle: string,
): Promise<{ ok: boolean; venmoHandle?: string | null; error?: string }> {
  const cleaned = handle.trim();
  if (cleaned && !normalizeVenmoHandle(cleaned)) {
    return { ok: false, error: "That doesn't look like a Venmo username" };
  }
  try {
    const data = obj(await rpc<unknown>("set_my_venmo_handle", { p_handle: cleaned }));
    if (data["ok"] === false) {
      const code = String(data["error"] ?? "");
      return {
        ok: false,
        error:
          code === "invalid_venmo_handle"
            ? "That doesn't look like a Venmo username"
            : "Couldn't save it",
      };
    }
    return { ok: true, venmoHandle: str(data["venmoHandle"]) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't save it" };
  }
}

/** Saves a payout method (Venmo, PayPal, or default Stripe Connect) on the creator's profile. */
export async function setMyPayoutMethod(input: {
  method: PayoutMethod;
  destination?: string;
  makeDefault?: boolean;
}): Promise<{ ok: boolean; destination?: string | null; error?: string }> {
  const cleaned = input.destination?.trim() ?? "";
  if (input.method === "venmo" && cleaned && !normalizeVenmoHandle(cleaned)) {
    return { ok: false, error: "That doesn't look like a Venmo username" };
  }
  if (input.method === "paypal" && cleaned && !isValidPayPalEmail(cleaned)) {
    return { ok: false, error: "Enter a valid PayPal email address" };
  }
  try {
    const data = obj(
      await rpc<unknown>("set_my_payout_method", {
        p_method: input.method,
        p_destination: cleaned || null,
        p_make_default: input.makeDefault ?? true,
      }),
    );
    if (data["ok"] === false) {
      return { ok: false, error: payoutErrorMessage(String(data["error"] ?? "")) };
    }
    return { ok: true, destination: str(data["destination"]) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't save payout method" };
  }
}

/** Submits taxpayer name confirmation (TikTok W-9 / payout compliance step). */
export async function setMyTaxInfo(
  legalName: string,
  confirmed = true,
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = legalName.trim();
  if (!confirmed || trimmed.length < 2) {
    return { ok: false, error: "Enter your full legal name to confirm" };
  }
  try {
    const data = obj(
      await rpc<unknown>("set_my_tax_info", {
        p_legal_name: trimmed,
        p_confirmed: confirmed,
      }),
    );
    if (data["ok"] === false) {
      return { ok: false, error: "Enter your full legal name to confirm" };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't save tax info" };
  }
}

/** Exchanges earned LIVE Diamonds for spendable Coins (1 diamond = 2 coins). */
export async function exchangeDiamondsForCoins(diamonds: number): Promise<{
  ok: boolean;
  diamonds?: number;
  coins?: number;
  remainingDiamonds?: number;
  coinBalance?: number;
  error?: string;
}> {
  const count = Math.floor(Number(diamonds));
  if (!Number.isFinite(count) || count < 1) {
    return { ok: false, error: "Enter at least 1 diamond to exchange" };
  }
  try {
    const data = obj(await rpc<unknown>("exchange_diamonds_for_coins", { p_diamonds: count }));
    if (data["ok"] === false) {
      const code = String(data["error"] ?? "");
      return {
        ok: false,
        error:
          code === "insufficient_diamonds"
            ? "Not enough diamonds to exchange"
            : code === "not_signed_in"
              ? "Sign in to exchange diamonds"
              : "Couldn't exchange diamonds right now",
      };
    }
    return {
      ok: true,
      diamonds: num(data["diamonds"], count),
      coins: num(data["coins"], count * COINS_PER_DIAMOND_EXCHANGE),
      remainingDiamonds: num(data["remainingDiamonds"]),
      coinBalance: num(data["coinBalance"]),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't exchange diamonds" };
  }
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function adminPayouts(limit = 200): Promise<AdminPayoutRow[]> {
  const data = obj(await rpc<unknown>("admin_payouts", { p_limit: limit }));
  return list(data["payouts"]).map((row) => ({
    ...mapPayout(row),
    userId: String(row["user_id"] ?? ""),
    venmoHandle: str(row["venmo_handle"]),
    paypalEmail: str(row["paypal_email"]),
    stripeConnectAccountId: str(row["stripe_connect_account_id"]),
    stripePayoutsEnabled: bool(row["stripe_payouts_enabled"]),
    taxInfoSubmitted: bool(row["tax_info_submitted"]),
    username: String(row["username"] ?? "unknown"),
    displayName: str(row["display_name"]),
    avatarUrl: str(row["avatar_url"]),
    currentDiamonds: num(row["current_diamonds"]),
    currentRealBalance: num(row["current_real_balance"]),
    totalEarned: num(row["total_earned"]),
    totalViews: num(row["total_views"]),
  }));
}

export async function adminPayoutStats(): Promise<PayoutStats> {
  try {
    const data = obj(await rpc<unknown>("admin_payout_stats"));
    return {
      pendingCount: num(data["pendingCount"]),
      paidCount: num(data["paidCount"]),
      requestedAmount: num(data["requestedAmount"]),
      paidAmount: num(data["paidAmount"]),
    };
  } catch {
    return { pendingCount: 0, paidCount: 0, requestedAmount: 0, paidAmount: 0 };
  }
}

export async function adminMarkPayoutPaid(
  payoutId: string,
  note?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const data = obj(
      await rpc<unknown>("admin_mark_creator_payout_paid", {
        p_payout_id: payoutId,
        p_note: note ?? null,
      }),
    );
    if (data["ok"] === false) {
      return { ok: false, error: String(data["error"] ?? "Couldn't mark it paid") };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't mark it paid" };
  }
}

export async function adminRejectPayout(
  payoutId: string,
  reason?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const data = obj(
      await rpc<unknown>("admin_reject_creator_payout", {
        p_payout_id: payoutId,
        p_reason: reason ?? null,
      }),
    );
    if (data["ok"] === false) {
      return { ok: false, error: String(data["error"] ?? "Couldn't reject payout") };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't reject payout" };
  }
}

// ---------------------------------------------------------------------------
// Live wallet
// ---------------------------------------------------------------------------

export type LiveWallet = Wallet & {
  loading: boolean;
  refresh: () => Promise<void>;
};

/**
 * Live wallet for the signed-in user. Re-reads on mount, on window focus, on
 * the app-wide wallet event, and on any realtime change to the wallet row or a
 * new payout, so the number is never stale after a gift or a cashout.
 */
export function useWallet(userId?: string | null): LiveWallet {
  const [wallet, setWallet] = useState<Wallet>(EMPTY_WALLET);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) {
      setWallet(EMPTY_WALLET);
      return;
    }
    setLoading(true);
    const next = await myWallet();
    if (!mounted.current) return;
    setLoading(false);
    setWallet(next);
  }, [userId]);

  useEffect(() => {
    void refresh();
    if (!userId) return;
    const onEvent = () => void refresh();
    window.addEventListener(WALLET_EVENT, onEvent);
    window.addEventListener("focus", onEvent);

    const channel = supabase
      .channel(`wallet:${userId}:${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_balance", filter: `user_id=eq.${userId}` },
        () => void refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "payouts", filter: `user_id=eq.${userId}` },
        () => void refresh(),
      )
      .subscribe();

    return () => {
      window.removeEventListener(WALLET_EVENT, onEvent);
      window.removeEventListener("focus", onEvent);
      void supabase.removeChannel(channel);
    };
  }, [userId, refresh]);

  return { ...wallet, loading, refresh };
}
