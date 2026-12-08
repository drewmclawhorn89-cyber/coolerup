import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, Coins, Loader2, Lock, Sparkles, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { CoinVenmoSheet } from "@/components/CoinVenmoSheet";
import { VenmoFreeCoins } from "@/components/VenmoFreeCoins";
import { useAuth } from "@/hooks/useAuth";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import {
  chargeCoinPackWithToken,
  coinPaymentStatus,
  createCoinVenmoOrder,
  myCoinVenmoOrders,
  type CoinPaymentStatus,
  type CoinVenmoOrderResult,
  type VenmoOrderRow,
} from "@/lib/coins.functions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import {
  amountString,
  buildVenmoNote,
  isVenmoOrderOpen,
  venmoAppUrl,
  venmoPayUrl,
  venmoStatusLabel,
  venmoStatusTone,
} from "@/lib/venmo";

export const Route = createFileRoute("/coins/recharge")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Recharge coins — Coolerup" },
      { name: "description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:title", content: "Recharge coins \u2014 Coolerup" },
      { property: "og:description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: RechargePage,
});

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }>;
type PayMethod = "venmo" | "gpay";

/** Rebuild a sheet payload from a stored order so "try again" works. */
function orderFromRow(row: VenmoOrderRow, recipient: string): ReadyOrder {
  const link = {
    handle: recipient,
    cents: row.amount_cents,
    referenceCode: row.reference_code,
  };
  return {
    ok: true,
    orderId: row.id,
    referenceCode: row.reference_code,
    amountCents: row.amount_cents,
    amountUsd: amountString(row.amount_cents),
    note: buildVenmoNote(row.reference_code),
    recipient,
    venmoUrl: venmoPayUrl(link),
    appUrl: venmoAppUrl(link),
  };
}

const TONE_CLASS: Record<string, string> = {
  pending: "bg-yellow-500/15 text-yellow-300",
  good: "bg-green-500/15 text-green-300",
  bad: "bg-red-500/15 text-red-400",
  muted: "bg-white/10 text-white/70",
};

/**
 * Coin purchases.
 *
 * Payment options: Venmo and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working Back / X buttons, double-tap
 * protection, and an unavailable fallback.
 */
function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [payMethod, setPayMethod] = useState<PayMethod>("venmo");
  const [buying, setBuying] = useState<string | null>(null);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [orders, setOrders] = useState<VenmoOrderRow[]>([]);
  const [activeOrder, setActiveOrder] = useState<ReadyOrder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const seenPaid = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  const userId = auth.user?.id;
  const recipient = payStatus?.venmoRecipient ?? null;
  const venmoReady = Boolean(payStatus?.venmoConfigured && recipient);
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checkingStatus && !venmoReady && !googlePayReady;

  useEffect(() => {
    let alive = true;
    setCheckingStatus(true);
    withPaymentTimeout(
      Promise.all([
        coinPaymentStatus().catch(() => null),
        googlePayDiagnose().catch(
          (): GooglePayDiagnosis => ({ ready: false, reason: "unsupported" }),
        ),
      ]),
      4_000,
    )
      .then(([status, diag]) => {
        if (!alive) return;
        setPayStatus(status);
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setPayStatus(null);
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setCheckingStatus(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!userId) {
      setOrders([]);
      return;
    }
    try {
      const rows = await myCoinVenmoOrders();
      setOrders(rows);
    } catch {
      // A failed poll shouldn't wipe the list or shout at the user.
    }
  }, [userId]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders]);

  // Announce a freshly approved order once, then refresh the wallet.
  useEffect(() => {
    let gained = false;
    for (const order of orders) {
      if (order.status !== "paid") continue;
      if (seenPaid.current.has(order.id)) continue;
      seenPaid.current.add(order.id);
      gained = true;
      toast.success(`+${order.coins.toLocaleString()} coins added`);
    }
    if (gained) {
      notifyCoinsChanged();
      void wallet.refresh();
    }
  }, [orders, wallet]);

  const hasOpenOrder = orders.some((o) => isVenmoOrderOpen(o.status));

  useEffect(() => {
    if (!userId || !hasOpenOrder) return;
    const timer = setInterval(() => void refreshOrders(), 8000);
    return () => clearInterval(timer);
  }, [userId, hasOpenOrder, refreshOrders]);

  const setWalletBalance = wallet.setBalance;

  const goBackToFeed = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBuying(null);
    setFailedMessage(null);
    void navigate({ to: "/" });
  };

  function requireSignIn(): boolean {
    if (auth.user) return true;
    auth.signIn();
    return false;
  }

  function finishDirectPurchase(balance: number, coins: number): void {
    setWalletBalance(balance);
    notifyCoinsChanged();
    toast.success(`+${coins.toLocaleString()} coins added!`);
  }

  async function handleBuyPack(pack: CoinPack) {
    if (inFlightRef.current) return;
    if (!requireSignIn()) return;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBuying(pack.id);

    try {
      if (payMethod === "gpay") {
        const out = await payWithGooglePayFlow({
          amountUsd: pack.cents / 100,
          label: pack.label,
          timeoutMs: PAYMENT_TIMEOUT_MS,
          execute: ({ paymentToken }) =>
            chargeCoinPackWithToken({
              data: { packId: pack.id, paymentToken },
            }),
        });
        if (attemptIdRef.current !== myAttempt) return;
        if (out.kind === "cancelled") return;
        if (out.kind === "timeout" || out.kind === "error") {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
          return;
        }
        if (out.result.ok) {
          finishDirectPurchase(out.result.balance, out.result.coins);
        } else {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
        }
        return;
      }

      if (!venmoReady) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }

      const result = await withPaymentTimeout(
        createCoinVenmoOrder({ data: { packId: pack.id } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!result.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      setActiveOrder(result);
      setSheetOpen(true);
      void refreshOrders();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBuying(null);
      }
    }
  }

  function resumeOrder(row: VenmoOrderRow) {
    if (!recipient) return;
    setActiveOrder(orderFromRow(row, recipient));
    setSheetOpen(true);
  }

  const visibleOrders = orders.filter((o) => o.status !== "canceled").slice(0, 5);
  const canBuy = payMethod === "gpay" || venmoReady;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-lg bg-black pb-24 text-white">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/15 bg-black px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back"
            onClick={goBackToFeed}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-white">Recharge coins</h1>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={goBackToFeed}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="space-y-5 px-4 pt-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#fe2c55] to-[#7a1030] p-5 text-white shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/70">Your balance</p>
          <p className="mt-1 flex items-baseline gap-2 font-display text-4xl font-extrabold">
            {wallet.balance == null ? "—" : wallet.balance.toLocaleString()}
            <span className="text-xl">🪙</span>
          </p>
          <p className="mt-2 text-xs text-white/75">
            {auth.user
              ? "Coins never expire. 100 coins = 50 diamonds for the streamer."
              : "Sign in to buy coins."}
          </p>
        </section>

        <section className="rounded-3xl border border-[#3D95CE]/30 bg-zinc-950 p-4">
          <h2 className="mb-2 text-sm font-extrabold text-white">Free coins</h2>
          <VenmoFreeCoins />
        </section>

        {noMethodsAvailable ? (
          <section className="space-y-4 rounded-2xl border border-white/15 bg-zinc-950 p-5 text-center">
            <p className="text-sm font-semibold text-white">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
            <button
              type="button"
              onClick={goBackToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </section>
        ) : failedMessage ? (
          <section className="space-y-4 rounded-2xl border border-red-500/40 bg-zinc-950 p-5 text-center">
            <p className="text-sm font-semibold text-white">{failedMessage}</p>
            <button
              type="button"
              onClick={goBackToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </section>
        ) : (
          <>
            <section className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-white/60">
                Payment method
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "venmo", label: "Venmo" },
                    { id: "gpay", label: "Google Pay" },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={buying !== null}
                    onClick={() => setPayMethod(id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold disabled:opacity-50 ${
                      payMethod === id
                        ? "border-white bg-white text-black"
                        : "border-white/20 bg-zinc-950 text-white"
                    }`}
                  >
                    <Wallet className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
            </section>

            {checkingStatus && (
              <div className="flex items-center gap-2 text-sm text-white/60">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking payment options…
              </div>
            )}

            {buying !== null && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-950 px-3 py-2.5 text-sm text-white">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Processing...
                </span>
                <button
                  type="button"
                  onClick={goBackToFeed}
                  className="rounded-lg border border-white/25 bg-black px-3 py-1 text-xs font-bold text-white"
                >
                  Close
                </button>
              </div>
            )}

            {!checkingStatus && payStatus && payMethod === "venmo" && !venmoReady && (
              <div className="rounded-2xl border border-yellow-500/40 bg-zinc-950 px-4 py-3 text-sm text-yellow-200">
                Venmo isn&apos;t available right now. Pick{" "}
                <span className="font-bold">Google Pay</span> above.
              </div>
            )}

            <section className="space-y-3">
              {COIN_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  disabled={buying !== null || !canBuy}
                  onClick={() => void handleBuyPack(pack)}
                  className="flex w-full items-center gap-4 rounded-2xl border border-white/15 bg-zinc-950 p-4 text-left text-white disabled:opacity-60"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-400">
                    <Coins className="h-6 w-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-extrabold text-white">
                      {pack.label}
                      {pack.badge && (
                        <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                          {pack.badge}
                        </span>
                      )}
                    </span>
                    <span className="text-sm text-white/60">
                      {usdFromCents(pack.cents)} one-time
                    </span>
                  </span>
                  {buying === pack.id ? (
                    <Loader2 className="h-5 w-5 animate-spin text-white/60" />
                  ) : (
                    <span className="rounded-full bg-[#fe2c55] px-4 py-2 text-xs font-extrabold text-white">
                      Buy
                    </span>
                  )}
                </button>
              ))}
            </section>

            {payMethod === "venmo" && venmoReady && recipient && (
              <p className="flex items-center justify-center gap-1.5 text-xs text-white/60">
                <Wallet className="h-3.5 w-3.5 text-[#3d95ce]" /> Paid with Venmo to{" "}
                <span className="font-bold text-white">@{recipient}</span>
              </p>
            )}
          </>
        )}

        {visibleOrders.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-extrabold text-white">Your orders</h2>
            {visibleOrders.map((order) => {
              const tone = venmoStatusTone(order.status);
              const canRetry = order.status === "rejected" && venmoReady;
              return (
                <article
                  key={order.id}
                  className="rounded-xl border border-white/15 bg-zinc-950 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-sm font-bold text-white">
                      {order.reference_code}
                    </code>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        TONE_CLASS[tone] ?? TONE_CLASS["muted"]
                      }`}
                    >
                      {venmoStatusLabel(order.status)}
                    </span>
                    <span className="ml-auto text-xs text-white/60">
                      {order.coins.toLocaleString()} coins · {usdFromCents(order.amount_cents)}
                    </span>
                  </div>
                  {order.admin_note && (
                    <p className="mt-1 text-xs text-white/60">Admin: “{order.admin_note}”</p>
                  )}
                  {canRetry && (
                    <button
                      type="button"
                      className="mt-2 rounded-lg border border-white/25 bg-black px-3 py-1.5 text-xs font-bold text-white"
                      onClick={() => resumeOrder(order)}
                    >
                      Send payment details again
                    </button>
                  )}
                </article>
              );
            })}
            {hasOpenOrder && (
              <p className="flex items-center gap-1.5 text-[11px] text-white/60">
                <Loader2 className="h-3 w-3 animate-spin" /> Checking for your payment…
              </p>
            )}
          </section>
        )}

        <section className="rounded-2xl border border-white/15 bg-zinc-950 p-4 text-sm text-white/70">
          <p className="mb-2 flex items-center gap-2 font-bold text-white">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Pay with Venmo or Google
              Pay.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Venmo orders arrive once
              your order code is matched.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> You must be 13+ to buy
              coins.
            </li>
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed border-white/20 p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-white">
            <Sparkles className="h-4 w-4 text-[#fe2c55]" /> Sending gifts
          </p>
          <p className="mt-1 text-white/70">
            Open any LIVE stream and tap the pink 🎁 button. Coins are deducted when the gift sends,
            and the streamer earns diamonds at 100 coins = 50 diamonds = $0.50.
          </p>
        </section>
      </div>

      <CoinVenmoSheet
        order={activeOrder}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSubmitted={() => void refreshOrders()}
      />
    </div>
  );
}
