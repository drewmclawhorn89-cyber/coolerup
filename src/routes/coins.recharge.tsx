import { useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, Coins, Loader2, Lock, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import {
  chargeCoinPackWithToken,
  coinPaymentStatus,
  type CoinPaymentStatus,
} from "@/lib/coins.functions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import { GooglePayButton } from "@/components/GooglePayButton";
import { StripePayButton } from "@/components/StripeCardForm";
import { stripeConfigured } from "@/lib/stripeConfig";

export const Route = createFileRoute("/coins/recharge")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Recharge coins — Coolerup" },
      { name: "description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:title", content: "Recharge coins — Coolerup" },
      { property: "og:description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: RechargePage,
});

type PayMethod = "card" | "gpay";

function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [payMethod, setPayMethod] = useState<PayMethod>("card");
  const [buyingPackId, setBuyingPackId] = useState<string | null>(null);
  const [selected, setSelected] = useState<CoinPack | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  const googlePayReady = Boolean(gpDiag?.ready);
  const cardReady = payStatus ? payStatus.stripeConfigured : stripeConfigured();
  const noMethodsAvailable = !checkingStatus && !cardReady && !googlePayReady;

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

  const goBackToFeed = () => {
    void navigate({ to: "/" });
  };

  function creditCoins(coins: number) {
    notifyCoinsChanged();
    void wallet.refresh();
    toast.success(`+${coins.toLocaleString()} coins added!`);
  }

  async function payWithGooglePay(pack: CoinPack) {
    if (inFlightRef.current) return;
    if (!auth.user) {
      void auth.signIn();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBuyingPackId(pack.id);
    setError(null);

    try {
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
        setError(out.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      if (out.result.ok) {
        creditCoins(out.result.coins);
        setSelected(null);
      } else {
        setError(out.result.message || PAYMENT_FAILED_MESSAGE);
      }
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBuyingPackId(null);
      }
    }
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
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white/80">
            <span>
              {auth.user
                ? "Coins save to your account across devices. 100 coins = 50 diamonds for the streamer."
                : "Sign in to buy coins."}
            </span>
            <a
              href="/wallet"
              className="font-bold text-white underline underline-offset-4 hover:text-white/90"
            >
              Balance &amp; cash out
            </a>
          </div>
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
                onClick={() => setPayMethod("card")}
                className={`h-10 rounded-xl border text-xs font-bold ${
                  payMethod === "card"
                    ? "border-white bg-black text-white"
                    : "border-white/20 bg-black text-white/65"
                }`}
              >
                Card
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
              {COIN_PACKS.map((pack) => {
                const isSelected = selected?.id === pack.id;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    disabled={buyingPackId !== null}
                    onClick={() => {
                      setError(null);
                      setSelected(isSelected ? null : pack);
                    }}
                    className={`flex w-full items-center gap-4 rounded-2xl border bg-black p-4 text-left text-white disabled:opacity-60 ${
                      isSelected ? "border-white" : "border-white/20"
                    }`}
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
                      {isSelected ? "Selected" : "Buy"}
                    </span>
                  </button>
                );
              })}
            </section>

            {selected && (
              <section className="space-y-3 rounded-2xl border border-white/20 bg-black p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-white/70">{selected.label}</span>
                  <span className="font-display text-lg font-extrabold text-white">
                    {usdFromCents(selected.cents)}
                  </span>
                </div>

                {!auth.user ? (
                  <button
                    type="button"
                    onClick={() => void auth.signIn()}
                    className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                  >
                    Sign in to buy
                  </button>
                ) : payMethod === "card" ? (
                  cardReady ? (
                    <StripePayButton
                      request={{ purpose: "coins", packId: selected.id }}
                      amountLabel={usdFromCents(selected.cents)}
                      label="Pay with card"
                      disabled={buyingPackId !== null}
                      onPaid={(result) => {
                        if (result.ok && result.coins) {
                          creditCoins(result.coins);
                          setSelected(null);
                        }
                      }}
                      onError={setError}
                    />
                  ) : (
                    <p className="text-center text-xs text-white/70">
                      {PAYMENTS_UNAVAILABLE_MESSAGE}
                    </p>
                  )
                ) : googlePayReady ? (
                  <GooglePayButton
                    onClick={() => void payWithGooglePay(selected)}
                    disabled={buyingPackId !== null}
                    busy={buyingPackId === selected.id}
                  />
                ) : (
                  <p className="text-center text-xs text-white/70">
                    {PAYMENTS_UNAVAILABLE_MESSAGE}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setError(null);
                  }}
                  className="h-10 w-full rounded-xl border border-white/25 bg-black text-xs font-bold text-white"
                >
                  Back to packs
                </button>
              </section>
            )}

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs text-red-400">
                {error}
              </p>
            )}
          </>
        )}

        <section className="rounded-2xl border border-white/20 bg-black p-4 text-sm text-white/75">
          <p className="mb-2 flex items-center gap-2 font-bold text-white">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Choose a coin pack and
              pay with a card or Google Pay.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Payments are processed
              securely by Stripe.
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
    </div>
  );
}
