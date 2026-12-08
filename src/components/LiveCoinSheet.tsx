import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Coins, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, type CoinPack } from "@/lib/coins";
import {
  chargeCoinPackWithToken,
  coinPaymentStatus,
  createCoinVenmoOrder,
  type CoinPaymentStatus,
  type CoinVenmoOrderResult,
} from "@/lib/coins.functions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { buildPendingPurchaseVenmoLinks } from "@/lib/pendingPurchases";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }> & { packId?: string };
type PayMethod = "venmo" | "gpay";

/**
 * Buy coins without leaving a LIVE stream.
 *
 * Payment options: Venmo (default) and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working X / Close button, double-tap
 * protection, and an unavailable fallback.
 */
export function LiveCoinSheet({
  open,
  onOpenChange,
  balance,
  signedIn,
  onOrderCreated,
  onSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  balance: number | null;
  signedIn: boolean;
  onOrderCreated: (order: ReadyOrder) => void;
  onSignIn: () => void;
}) {
  const [status, setStatus] = useState<CoinPaymentStatus | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [buying, setBuying] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod>("venmo");
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBuying(null);
      setFailedMessage(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBuying(null);
    setFailedMessage(null);
    let alive = true;
    setLoadingStatus(true);

    withPaymentTimeout(
      Promise.all([
        coinPaymentStatus().catch(() => ({
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
          packs: [],
        })),
        googlePayDiagnose().catch(
          (): GooglePayDiagnosis => ({ ready: false, reason: "unsupported" }),
        ),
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
        setStatus({
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
          packs: [],
        });
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setLoadingStatus(false);
      });

    return () => {
      alive = false;
    };
  }, [open]);

  const venmoReady = status ? Boolean(status.venmoConfigured && status.venmoRecipient) : Boolean(DEFAULT_VENMO_RECIPIENT);
  const googlePayReady = Boolean(gpDiag?.ready);
  const recipient = status?.venmoRecipient ?? DEFAULT_VENMO_RECIPIENT;
  const noMethodsAvailable = !loadingStatus && !venmoReady && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBuying(null);
    setFailedMessage(null);
    onOpenChange(false);
  };

  function finishDirectPurchase(coins: number): void {
    notifyCoinsChanged();
    toast.success(`+${coins.toLocaleString()} coins added!`);
    handleClose();
  }

  async function buy(pack: CoinPack) {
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
          finishDirectPurchase(out.result.coins);
        } else {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
        }
        return;
      }

      if (!venmoReady || !recipient) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }

      let result: CoinVenmoOrderResult | null = null;
      try {
        result = await withPaymentTimeout(
          createCoinVenmoOrder({ data: { packId: pack.id } }),
          PAYMENT_TIMEOUT_MS,
        );
      } catch (err) {
        if (err instanceof PaymentTimeoutError) throw err;
        result = null;
      }

      if (attemptIdRef.current !== myAttempt) return;
      if (result && result.ok) {
        onOrderCreated({ ...result, packId: pack.id } as ReadyOrder);
        return;
      }
      if (
        result &&
        !result.ok &&
        /unauthorized|authorization header|not_signed_in|jwt|session/i.test(result.message || "")
      ) {
        onSignIn();
        return;
      }

      // Direct manual Venmo checkout fallback when coin_venmo_orders RPC/table is unavailable.
      const links = buildPendingPurchaseVenmoLinks({
        recipient,
        amountCents: pack.cents,
        note: `Coolerup ${pack.label}`,
      });
      onOrderCreated({
        ok: true,
        orderId: "",
        referenceCode: "",
        packId: pack.id,
        amountCents: pack.cents,
        amountUsd: links.amountUsd,
        note: `Coolerup ${pack.label}`,
        recipient: links.recipient,
        venmoUrl: links.venmoUrl,
        appUrl: links.appUrl,
      });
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

  const canBuy = payMethod === "gpay" || venmoReady;

  return (
    <Drawer open={open} onOpenChange={(next) => !next && handleClose()}>
      <DrawerContent
        className="max-h-[82dvh] border-t border-white/15 bg-black text-white focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Buy coins</DrawerTitle>
        <DrawerDescription className="sr-only">
          Buy a coin pack with Venmo without leaving the LIVE stream.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 font-display text-2xl font-extrabold text-white">
                <Coins className="h-5 w-5 text-yellow-400" /> Buy coins
              </p>
              <p className="mt-0.5 text-sm text-white/60">
                Your balance:{" "}
                <span className="font-extrabold text-yellow-400">
                  {balance == null ? "\u2014" : balance.toLocaleString()}
                </span>{" "}
                🪙
              </p>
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
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-white/15 bg-black p-1">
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

              {!loadingStatus && status && payMethod === "venmo" && !venmoReady && (
                <div className="mt-4 rounded-2xl border border-yellow-500/40 bg-black px-4 py-3 text-sm text-yellow-200">
                  Venmo isn&apos;t available right now. Choose{" "}
                  <span className="font-bold">Google Pay</span> above.
                </div>
              )}

              <div className="mt-4 space-y-2">
                {COIN_PACKS.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    disabled={buying !== null || !canBuy}
                    onClick={() => void buy(pack)}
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

              {payMethod === "venmo" && venmoReady && recipient && (
                <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-white/60">
                  <Wallet className="h-3.5 w-3.5 text-[#3d95ce]" /> Pay with Venmo to{" "}
                  <span className="font-bold text-white">@{recipient}</span>
                </p>
              )}

              <p className="mt-4 flex items-start gap-2 rounded-2xl border border-white/15 bg-black p-3 text-xs text-white/60">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
                {payMethod === "venmo"
                  ? "You send the exact amount to the Coolerup Venmo account. Tap I Paid next to submit for approval — coins credit to your account once approved."
                  : "Pay with Google Pay or switch to Venmo above."}
              </p>

              <p className="mt-3 text-center text-[10px] text-white/40">
                100 coins = 50 diamonds = $0.50 for the streamer. Gifts are non-refundable.
              </p>

              {payMethod === "venmo" && venmoReady && (
                <a
                  href="https://venmo.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleClose}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-white/20 bg-black py-2.5 text-xs font-bold text-white"
                >
                  Open Venmo <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              )}
            </>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
