import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Gift, Loader2, ShieldCheck, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import {
  formatUsd,
  giftCardPriceCents,
  isEmail,
  type GiftCardBrand,
  type GiftCardOrder,
} from "@/lib/giftcards";
import { giftCardStatus, purchaseGiftCard, reserveGiftCardOrder } from "@/lib/giftcards.functions";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";

type Props = {
  /** The card being bought. `null` closes the sheet. */
  card: GiftCardBrand | null;
  /** Optional pre-selected whole-dollar amount (falls back to the card's default). */
  initialAmount?: number | null;
  handle?: string | null;
  userId?: string | null | undefined;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

/**
 * Gift card checkout sheet (Venmo + Google Pay only, zero Stripe).
 *
 * Enforces a strict 10-second timeout, working X / Close buttons, and
 * double-submit protection.
 */
export function GiftCardSheet({
  card,
  initialAmount,
  handle,
  onClose,
  onPurchased,
  onSignIn,
}: Props) {
  const open = Boolean(card);
  const [amount, setAmount] = useState<number>(0);
  const [email, setEmail] = useState("");
  const [checking, setChecking] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [busy, setBusy] = useState<"venmo" | "gpay" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deliveredOrder, setDeliveredOrder] = useState<GiftCardOrder | null>(null);
  const [reservedVenmo, setReservedVenmo] = useState<{
    order: GiftCardOrder;
    venmoUrl: string;
    recipient: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open || !card) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusy(null);
      setError(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    const preferred =
      initialAmount && card.amounts.includes(initialAmount)
        ? initialAmount
        : (card.amounts[1] ?? card.amounts[0] ?? 25);
    setAmount(preferred);
    setDeliveredOrder(null);
    setReservedVenmo(null);
    setError(null);
    setBusy(null);
    setCopied(false);
    setChecking(true);

    let alive = true;
    withPaymentTimeout(
      Promise.all([
        giftCardStatus().catch(() => ({
          providerConfigured: false,
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
        })),
        googlePayDiagnose().catch((): GooglePayDiagnosis => ({
          ready: false,
          reason: "unsupported",
        })),
      ]),
      4_000,
    )
      .then(([status, diag]) => {
        if (!alive) return;
        setVenmoAvailable(Boolean(status?.venmoConfigured && status?.venmoRecipient));
        setGpDiag(diag);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
        setGpDiag({ ready: false, reason: "unsupported" });
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    if (typeof supabase?.auth?.getUser === "function") {
      supabase.auth
        .getUser()
        .then(({ data }) => {
          if (!alive) return;
          const accountEmail = data.user?.email;
          if (accountEmail) setEmail((cur) => cur || accountEmail);
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
    };
  }, [open, card, initialAmount]);

  if (!card) return null;

  const priceCents = giftCardPriceCents(card.id, amount) ?? 0;
  const trimmedEmail = email.trim().toLowerCase();
  const emailOk = isEmail(trimmedEmail);
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setError(null);
    onClose();
  };

  const copyCode = async () => {
    if (!deliveredOrder?.code) return;
    try {
      await navigator.clipboard.writeText(deliveredOrder.code);
      setCopied(true);
      toast.success("Code copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy — highlight the code manually");
    }
  };

  async function payWithVenmo() {
    if (!card || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid delivery email address first");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("venmo");
    setError(null);

    try {
      const res = await withPaymentTimeout(
        reserveGiftCardOrder({
          data: { cardId: card.id, amount, recipientEmail: trimmedEmail },
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setError(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      setReservedVenmo({ order: res.order, venmoUrl: res.venmoUrl, recipient: res.recipient });
      onPurchased?.(res.order);
      toast.success("Gift card order created — complete your Venmo payment");
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(null);
      }
    }
  }

  async function payWithGooglePay() {
    if (!card || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid delivery email address first");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("gpay");
    setError(null);

    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `${card.name} $${amount} gift card`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          purchaseGiftCard({
            data: {
              cardId: card.id,
              amount,
              recipientEmail: trimmedEmail,
              paymentToken,
            },
          }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind !== "done") {
        setError(out.message || PAYMENT_FAILED_MESSAGE);
        return;
      }
      if (!out.result.ok) {
        setError(out.result.message || PAYMENT_FAILED_MESSAGE);
        return;
      }

      setDeliveredOrder(out.result.order);
      onPurchased?.(out.result.order);
      toast.success("Gift card delivered!");
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(null);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-white">
              <Gift className="h-5 w-5 text-white" />
              {deliveredOrder
                ? "Your gift card"
                : reservedVenmo
                  ? "Complete Venmo payment"
                  : `${card.name} gift card`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {deliveredOrder
                ? `Saved to your account · ${deliveredOrder.recipient_email}`
                : reservedVenmo
                  ? `Order saved for ${reservedVenmo.order.recipient_email}`
                  : `${card.blurb} · delivered to your account & email`}
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {deliveredOrder ? (
          <div className="space-y-4">
            <div className={`rounded-2xl bg-gradient-to-br ${card.face} p-5 text-white shadow-lg`}>
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs uppercase tracking-widest text-white/75">Gift card</p>
                  <p className="font-display text-2xl">{card.name}</p>
                </div>
                <span className="text-3xl">{card.emoji}</span>
              </div>
              <p className="mt-6 font-mono text-2xl tracking-wider">
                {formatUsd(deliveredOrder.amount_cents)}
              </p>
            </div>

            {deliveredOrder.code && (
              <div className="rounded-xl border border-white/20 bg-black p-4">
                <p className="text-xs uppercase tracking-wide text-white/60">Redemption code</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="break-all font-mono text-base font-bold text-white">
                    {deliveredOrder.code}
                  </code>
                  <button
                    type="button"
                    aria-label="Copy code"
                    onClick={() => void copyCode()}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/25 bg-black text-white"
                  >
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </button>
                </div>
                {deliveredOrder.redemption_url ? (
                  <a
                    href={deliveredOrder.redemption_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-sm text-white underline"
                  >
                    Redeem on {card.name} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : reservedVenmo ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-white/20 bg-black p-4 text-sm text-white">
              <p className="font-semibold">
                Send {formatUsd(reservedVenmo.order.amount_cents)} to @{reservedVenmo.recipient} on
                Venmo
              </p>
              <p className="mt-1 text-xs text-white/70">
                Your order appears in My Gift Cards while waiting for payment confirmation.
              </p>
            </div>
            <a
              href={reservedVenmo.venmoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Open Venmo <ExternalLink className="h-4 w-4" />
            </a>
            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold text-white">Choose an amount</p>
              <div className="grid grid-cols-3 gap-2">
                {card.amounts.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setAmount(value)}
                    className={`rounded-xl border py-3 text-sm font-bold ${
                      amount === value
                        ? "border-white bg-black text-white underline underline-offset-4"
                        : "border-white/20 bg-black text-white/75"
                    }`}
                  >
                    ${value}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="gift-email" className="mb-1 block text-sm font-semibold text-white">
                Deliver to
              </label>
              <input
                id="gift-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-white/25 bg-black px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
              />
              <p className="mt-1 text-xs text-white/60">
                The code saves to My Gift Cards and is delivered for this email.
              </p>
            </div>

            <div className="rounded-xl border border-white/20 bg-black p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-white/70">Card value</span>
                <span className="font-semibold text-white">{formatUsd(priceCents)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-white/70">Fees</span>
                <span className="font-semibold text-white">$0.00</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-white/15 pt-2">
                <span className="font-semibold text-white">Total today</span>
                <span className="font-display text-lg text-white">{formatUsd(priceCents)}</span>
              </div>
            </div>

            {!handle ? (
              <button
                type="button"
                onClick={() => onSignIn?.()}
                className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
              >
                Sign in to buy
              </button>
            ) : checking ? (
              <div className="flex items-center justify-center gap-2 py-3 text-sm text-white/70">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking payment options…
              </div>
            ) : noMethodsAvailable ? (
              <div className="space-y-3 rounded-xl border border-white/20 bg-black p-4 text-center">
                <p className="text-sm font-semibold text-white">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
                <button
                  type="button"
                  onClick={handleClose}
                  className="h-10 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
                >
                  Close
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {venmoAvailable && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void payWithVenmo()}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#008CFF] text-sm font-extrabold text-white disabled:opacity-60"
                  >
                    {busy === "venmo" ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                      </>
                    ) : (
                      <>
                        <Wallet className="h-4 w-4" /> Pay with Venmo
                      </>
                    )}
                  </button>
                )}

                {googlePayReady && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void payWithGooglePay()}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-extrabold text-white disabled:opacity-60"
                  >
                    {busy === "gpay" ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                      </>
                    ) : (
                      "Pay with Google Pay"
                    )}
                  </button>
                )}
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs text-red-400">
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>

            <p className="flex items-center justify-center gap-1.5 text-[11px] text-white/60">
              <ShieldCheck className="h-3.5 w-3.5" /> Venmo &amp; Google Pay only · no Stripe.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
