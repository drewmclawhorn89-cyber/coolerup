import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Coins, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, type CoinPack } from "@/lib/coins";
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
import { stripeConfigured } from "@/lib/stripeConfig";
import { StripePayButton } from "@/components/StripeCardForm";
import { payWithGooglePayFlow } from "@/lib/walletPay";

type PayMethod = "card" | "gpay";

/**
 * Buy coins without leaving a LIVE stream.
 *
 * Payment options: a card through Stripe (default) and Google Pay. Venmo has
 * been removed. Enforces a timeout, always-working X / Close button, double-tap
 * protection, and an unavailable fallback.
 */
export function LiveCoinSheet({
  open,
  onOpenChange,
  balance,
  signedIn,
  onSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  balance: number | null;
  signedIn: boolean;
  onOrderCreated?: (order: unknown) => void;
  onSignIn: () => void;
}) {
  const [status, setStatus] = useState<CoinPaymentStatus | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [buying, setBuying] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod>("card");
  const [selected, setSelected] = useState<CoinPack | null>(null);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBuying(null);
      setFailedMessage(null);
      setSelected(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBuying(null);
    setFailedMessage(null);
    setSelected(null);
    let alive = true;
    setLoadingStatus(true);

    withPaymentTimeout(
      Promise.all([
        coinPaymentStatus().catch(() => ({ stripeConfigured: false, packs: [] })),
        googlePayDiagnose().catch((): GooglePayDiagnosis => ({
          ready: false,
          reason: "unsupported",
        })),
      ]),
      4_000,
    )
      .then(([nextStatus, diag]) => {
        if (!alive) return;
        setStatus(nextStatus);
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setStatus({ stripeConfigured: false, packs: [] });
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setLoadingStatus(false);
      });

    return () => {
      alive = false;
    };
  }, [open]);

  const cardReady = status ? status.stripeConfigured : stripeConfigured();
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !loadingStatus && !cardReady && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBuying(null);
    setFailedMessage(null);
    setSelected(null);
    onOpenChange(false);
  };

  function finishDirectPurchase(coins: number): void {
    notifyCoinsChanged();
    toast.success(`+${coins.toLocaleString()} coins added!`);
    handleClose();
  }

  async function buyWithGooglePay(pack: CoinPack) {
    if (inFlightRef.current) return;
    if (!signedIn) {
      onSignIn();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBuying(pack.id);

    try {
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
        finishDirectPurchase(out.result.coins);
      } else {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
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

  function choosePack(pack: CoinPack) {
    if (!signedIn) {
      onSignIn();
      return;
    }
    setFailedMessage(null);
    if (payMethod === "gpay") {
      void buyWithGooglePay(pack);
      return;
    }
    setSelected(pack);
  }

  const canBuy = payMethod === "gpay" ? googlePayReady : cardReady;

  return (
    <Drawer open={open} onOpenChange={(next) => !next && handleClose()}>
      <DrawerContent
        className="max-h-[82dvh] border-t border-white/15 bg-black text-white focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Buy coins</DrawerTitle>
        <DrawerDescription className="sr-only">
          Buy a coin pack with a card without leaving the LIVE stream.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 font-display text-2xl font-extrabold text-white">
                <Coins className="h-5 w-5 text-yellow-400" /> Buy coins
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-white/60">
                <span>
                  Your balance:{" "}
                  <span className="font-extrabold text-yellow-400">
                    {balance == null ? "\u2014" : balance.toLocaleString()}
                  </span>{" "}
                  🪙
                </span>
                <a
                  href="/wallet"
                  onClick={handleClose}
                  className="text-xs font-semibold text-white/80 underline underline-offset-4 hover:text-white"
                >
                  Balance &amp; cash out
                </a>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={handleClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {noMethodsAvailable ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-white/20 bg-black p-4 text-center text-sm text-white">
                {PAYMENTS_UNAVAILABLE_MESSAGE}
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : failedMessage ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-red-500/40 bg-black p-4 text-center text-sm font-semibold text-white">
                {failedMessage}
              </div>
              <button
                type="button"
                onClick={() => setFailedMessage(null)}
                className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
              >
                Close
              </button>
            </div>
          ) : selected ? (
            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="flex items-center gap-1.5 text-xs font-bold text-white/70"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to packs
              </button>
              <div className="rounded-2xl border border-white/20 bg-black p-4">
                <p className="text-sm font-extrabold text-white">{selected.label}</p>
                <p className="text-xs text-white/60">
                  {selected.coins.toLocaleString()} coins · {usdFromCents(selected.cents)} one-time
                </p>
              </div>
              <StripePayButton
                request={{ purpose: "coins", packId: selected.id }}
                amountLabel={usdFromCents(selected.cents)}
                label="Pay with card"
                onPaid={(result) => {
                  if (result.ok && result.kind === "coins") {
                    finishDirectPurchase(result.coins ?? selected.coins);
                  }
                }}
                onError={setFailedMessage}
              />
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-white/15 bg-black p-1">
                {(
                  [
                    { id: "card", label: "Card" },
                    { id: "gpay", label: "Google Pay" },
                  ] as const
                ).map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={buying !== null}
                    onClick={() => setPayMethod(id)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold disabled:opacity-50 ${
                      payMethod === id
                        ? "border-white bg-black text-white underline underline-offset-4"
                        : "border-white/20 bg-black text-white/75"
                    }`}
                  >
                    <Wallet className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>

              {loadingStatus && (
                <p className="mt-4 flex items-center gap-2 text-sm text-white/60">
                  <Loader2 className="h-4 w-4 animate-spin" /> Checking payment options…
                </p>
              )}

              {buying !== null && (
                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-black px-3 py-2.5 text-sm text-white">
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing...
                  </span>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="rounded-lg border border-white/25 bg-black px-3 py-1 text-xs font-bold text-white"
                  >
                    Close
                  </button>
                </div>
              )}

              <div className="mt-4 space-y-2">
                {COIN_PACKS.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    disabled={buying !== null || !canBuy}
                    onClick={() => choosePack(pack)}
                    className="flex w-full items-center gap-3 rounded-2xl border border-white/20 bg-black p-3 text-left text-white disabled:opacity-50"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-400">
                      <Coins className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-extrabold text-white">
                        {pack.label}
                        {pack.badge && (
                          <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                            {pack.badge}
                          </span>
                        )}
                      </span>
                      <span className="text-xs text-white/60">
                        {usdFromCents(pack.cents)} one-time
                      </span>
                    </span>
                    {buying === pack.id ? (
                      <Loader2 className="h-5 w-5 animate-spin text-white/60" />
                    ) : (
                      <span className="flex items-center gap-1 rounded-full bg-[#fe2c55] px-3 py-1.5 text-xs font-extrabold text-white">
                        Buy
                      </span>
                    )}
                  </button>
                ))}
              </div>

              <p className="mt-4 flex items-start gap-2 rounded-2xl border border-white/15 bg-black p-3 text-xs text-white/60">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
                {payMethod === "gpay"
                  ? "Pay with a card already saved in your Google Wallet. Coins credit instantly."
                  : "Pay by card through Stripe. Coins credit to your account the moment the payment clears."}
              </p>

              <p className="mt-3 text-center text-[10px] text-white/40">
                100 coins = 50 diamonds = $0.50 for the streamer. Gifts are non-refundable.
              </p>
            </>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
