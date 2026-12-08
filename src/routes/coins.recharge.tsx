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
import {
  DEFAULT_VENMO_RECIPIENT,
  amountString,
  buildVenmoNote,
  isVenmoOrderOpen,
  venmoAppUrl,
  venmoPayUrl,
  venmoStatusLabel,
} from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";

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

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }> & { packId?: string };
type PayMethod = "venmo" | "gpay";

function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [payMethod, setPayMethod] = useState<PayMethod>("venmo");
  const [buyingPackId, setBuyingPackId] = useState<string | null>(null);
  const [orders, setOrders] = useState<VenmoOrderRow[]>([]);
  const [activeOrder, setActiveOrder] = useState<ReadyOrder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  const userId = auth.user?.id;
  const recipient = payStatus?.venmoRecipient ?? DEFAULT_VENMO_RECIPIENT;
  const venmoReady = payStatus
    ? Boolean(payStatus.venmoConfigured && recipient)
    : Boolean(recipient);
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checkingStatus && !venmoReady && !googlePayReady;

  useEffect(() => {
    let alive = true;
    setCheckingStatus(true);
    withPaymentTimeout(
      Promise.all([
        coinPaymentStatus().catch(() => null),
        googlePayDiagnose().catch((): GooglePayDiagnosis => ({
          ready: false,
          reason: "unsupported",
        })),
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
      setOrders(await myCoinVenmoOrders());
    } catch {
      // ignore offline read errors
    }
  }, [userId]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders]);

  const hasOpenOrders = orders.some((o) => isVenmoOrderOpen(o.status));

  useEffect(() => {
    if (!userId || !hasOpenOrders) return;
    const timer = window.setInterval(() => {
      void refreshOrders();
      void wallet.refresh();
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [userId, hasOpenOrders, refreshOrders, wallet]);

  const goBackToFeed = () => {
    void navigate({ to: "/" });
  };

  async function handleBuyPack(pack: CoinPack) {
    if (inFlightRef.current) return;
    if (!auth.user) {
      void auth.signIn();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBuyingPackId(pack.id);

    try {
      if (payMethod === "gpay") {
        const out = await payWithGooglePayFlow({
          amountUsd: pack.cents / 100,
          label: pack.label,
          timeoutMs: PAYMENT_TIMEOUT_MS,
          execute: ({ paymentToken }) =>
            chargeCoinPackWithToken({ data: { packId: pack.id, paymentToken } }),
        });
        if (attemptIdRef.current !== myAttempt) return;
        if (out.kind === "cancelled") return;
        if (out.kind !== "done") {
          toast.error(out.message || PAYMENT_FAILED_MESSAGE);
          return;
        }
        if (out.result.ok) {
          notifyCoinsChanged();
          void wallet.refresh();
          toast.success(`+${out.result.coins.toLocaleString()} coins added!`);
        } else {
          toast.error(out.result.message || PAYMENT_FAILED_MESSAGE);
        }
        return;
      }

      const result = await withPaymentTimeout(
        createCoinVenmoOrder({ data: { packId: pack.id } }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!result.ok) {
        toast.error(result.message || PAYMENT_FAILED_MESSAGE);
        return;
      }

      setActiveOrder({ ...result, packId: pack.id });
      setSheetOpen(true);
      void refreshOrders();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        toast.error(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBuyingPackId(null);
      }
    }
  }

  function reopenOrder(order: VenmoOrderRow) {
    const rec = recipient || DEFAULT_VENMO_RECIPIENT;
    const link = { handle: rec, cents: order.amount_cents, referenceCode: order.reference_code };
    setActiveOrder({
      ok: true,
      orderId: order.id,
      referenceCode: order.reference_code,
      packId: order.pack_id,
      amountCents: order.amount_cents,
      amountUsd: amountString(order.amount_cents),
      note: buildVenmoNote(order.reference_code),
      recipient: rec,
      venmoUrl: venmoPayUrl(link),
      appUrl: venmoAppUrl(link),
    });
    setSheetOpen(true);
  }

  return (
    <div className="mx-auto min-h-dvh w-full max-w-lg bg-black pb-24 text-white">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/15 bg-black px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back"
            onClick={goBackToFeed}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-white">Recharge coins</h1>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={goBackToFeed}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="space-y-5 px-4 pt-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#fe2c55] to-[#7a1030] p-5 text-white shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/75">
            Your balance
          </p>
          <p className="mt-1 flex items-baseline gap-2 font-display text-4xl font-extrabold text-white">
            {wallet.balance == null ? "—" : wallet.balance.toLocaleString()}
            <span className="text-xl">🪙</span>
          </p>
          <p className="mt-2 text-xs text-white/80">
            {auth.user
              ? "Coins save to your account across devices. 100 coins = 50 diamonds for the streamer."
              : "Sign in to buy coins."}
          </p>
        </section>

        <section className="rounded-3xl border border-white/20 bg-black p-4">
          <h2 className="mb-2 text-sm font-extrabold text-white">Free coins</h2>
          <VenmoFreeCoins />
        </section>

        {noMethodsAvailable ? (
          <section className="space-y-4 rounded-2xl border border-white/20 bg-black p-5 text-center">
            <p className="text-sm font-semibold text-white">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
            <button
              type="button"
              onClick={goBackToFeed}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </section>
        ) : (
          <>
            {checkingStatus && (
              <div className="flex items-center gap-2 text-sm text-white/70">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking payment options…
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPayMethod("venmo")}
                className={`h-10 rounded-xl border text-xs font-bold ${
                  payMethod === "venmo"
                    ? "border-white bg-black text-white"
                    : "border-white/20 bg-black text-white/65"
                }`}
              >
                Venmo
              </button>
              <button
                type="button"
                onClick={() => setPayMethod("gpay")}
                className={`h-10 rounded-xl border text-xs font-bold ${
                  payMethod === "gpay"
                    ? "border-white bg-black text-white"
                    : "border-white/20 bg-black text-white/65"
                }`}
              >
                Google Pay
              </button>
            </div>

            <section className="space-y-3">
              {COIN_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  disabled={buyingPackId !== null}
                  onClick={() => void handleBuyPack(pack)}
                  className="flex w-full items-center gap-4 rounded-2xl border border-white/20 bg-black p-4 text-left text-white disabled:opacity-60"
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
                    <span className="text-sm text-white/70">
                      {usdFromCents(pack.cents)} one-time
                    </span>
                  </span>
                  <span className="rounded-full bg-[#fe2c55] px-4 py-2 text-xs font-extrabold text-white">
                    {buyingPackId === pack.id ? "..." : "Buy"}
                  </span>
                </button>
              ))}
            </section>

            {venmoReady && recipient && payMethod === "venmo" && (
              <p className="flex items-center justify-center gap-1.5 text-xs text-white/70">
                <Wallet className="h-3.5 w-3.5 text-white" /> Pay with Venmo to{" "}
                <span className="font-bold text-white">@{recipient}</span>
              </p>
            )}
          </>
        )}

        {orders.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-extrabold text-white">Your coin orders</h2>
            {orders.slice(0, 8).map((order) => (
              <article
                key={order.id}
                className="rounded-xl border border-white/20 bg-black p-3 text-white"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-xs font-bold text-white">
                    {order.reference_code}
                  </code>
                  <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] font-bold text-white/80">
                    {venmoStatusLabel(order.status)}
                  </span>
                  <span className="ml-auto text-xs text-white/70">
                    {order.coins.toLocaleString()} coins · {usdFromCents(order.amount_cents)}
                  </span>
                </div>
                {order.status === "awaiting_payment" && (
                  <button
                    type="button"
                    onClick={() => reopenOrder(order)}
                    className="mt-2 rounded-lg border border-white/25 bg-black px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Open Venmo instructions
                  </button>
                )}
              </article>
            ))}
          </section>
        )}

        <section className="rounded-2xl border border-white/20 bg-black p-4 text-sm text-white/75">
          <p className="mb-2 flex items-center gap-2 font-bold text-white">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Choose a coin pack and
              pay with Venmo or Google Pay.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Submit your Venmo
              handle after sending so your order can be matched.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Coins credit to your
              account across every device.
            </li>
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed border-white/25 bg-black p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-white">
            <Sparkles className="h-4 w-4 text-[#fe2c55]" /> Sending gifts
          </p>
          <p className="mt-1 text-white/75">
            Open any LIVE stream and tap the pink 🎁 button. Coins are deducted when the gift sends,
            and the streamer earns diamonds at 100 coins = 50 diamonds = $0.50.
          </p>
        </section>
      </div>

      <CoinVenmoSheet
        order={activeOrder}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSubmitted={() => {
          void refreshOrders();
          void wallet.refresh();
        }}
      />
    </div>
  );
}
