import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Gift, Loader2, Wallet, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { giftCardStatus, purchaseGiftCard, reserveGiftCardOrder } from "@/lib/giftcards.functions";
import {
  formatUsd,
  giftCardPriceCents,
  isEmail,
  type GiftCardBrand,
  type GiftCardOrder,
} from "@/lib/giftcards";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { DEFAULT_VENMO_RECIPIENT, amountString } from "@/lib/venmo";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type Props = {
  /** The card being bought. `null` closes the sheet. */
  card: GiftCardBrand | null;
  /** Optional pre-selected whole-dollar amount (falls back to the card's default). */
  initialAmount?: number | null;
  handle?: string | null;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

/**
 * Gift card checkout.
 *
 * Payment options: Venmo and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working X / Close button, double-tap
 * protection, and an unavailable fallback.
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
  const [stage, setStage] = useState<"choose" | "done">("choose");
  const [busyMode, setBusyMode] = useState<"gpay" | "venmo" | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [providerLive, setProviderLive] = useState<boolean | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [venmoPayLink, setVenmoPayLink] = useState<string | null>(null);
  const [pendingRecipient, setPendingRecipient] = useState<string>(`@${DEFAULT_VENMO_RECIPIENT}`);
  const [copied, setCopied] = useState(false);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  // Reset for each new card and check Venmo + Google Pay availability with a short timeout.
  useEffect(() => {
    if (!open || !card) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusyMode(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    const preferred =
      initialAmount && card.amounts.includes(initialAmount)
        ? initialAmount
        : (card.amounts[1] ?? card.amounts[0] ?? 25);
    setAmount(preferred);
    setStage("choose");
    setError(null);
    setFailedMessage(null);
    setOrder(null);
    setVenmoPayLink(null);
    setPendingRecipient(`@${DEFAULT_VENMO_RECIPIENT}`);
    setBusyMode(null);
    setCopied(false);
    setChecking(true);

    let alive = true;
    const statusPromise = withPaymentTimeout(
      Promise.all([
        googlePayDiagnose().catch(
          (): GooglePayDiagnosis => ({ ready: false, reason: "unsupported" }),
        ),
        giftCardStatus().catch(() => ({
          providerConfigured: false,
          venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
          venmoRecipient: DEFAULT_VENMO_RECIPIENT,
        })),
      ]),
      4_000,
    );

    statusPromise
      .then(([diag, status]) => {
        if (!alive) return;
        setGpDiag(diag);
        setProviderLive(status?.providerConfigured ?? null);
        setVenmoAvailable(status?.venmoConfigured !== false);
        if (status?.venmoRecipient) {
          setPendingRecipient(`@${status.venmoRecipient}`);
        }
      })
      .catch(() => {
        if (!alive) return;
        setGpDiag({ ready: false, reason: "unsupported" });
        setProviderLive(null);
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open, card, initialAmount]);

  // Prefill the delivery email from the signed-in account.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (!alive) return;
        const accountEmail = data.user?.email;
        if (accountEmail) setEmail((cur) => cur || accountEmail);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  if (!card) return null;

  const priceCents = giftCardPriceCents(card.id, amount) ?? 0;
  const emailOk = isEmail(email);
  const busy = busyMode !== null;
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusyMode(null);
    setFailedMessage(null);
    setError(null);
    onClose();
  };

  const handleCloseToFeed = () => {
    handleClose();
    navigateBackToFeed();
  };

  const finish = (next: GiftCardOrder) => {
    setOrder(next);
    setStage("done");
    onPurchased?.(next);
  };

  const ensureReadyToPay = (): boolean => {
    setError(null);
    setFailedMessage(null);
    if (!handle) {
      onSignIn?.();
      return false;
    }
    if (!emailOk) {
      setError("Enter a valid email so we know where to send the code.");
      return false;
    }
    return true;
  };

  const payWithGooglePay = async () => {
    if (inFlightRef.current) return;
    if (!ensureReadyToPay()) return;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("gpay");

    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `${card.name} $${amount}`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          purchaseGiftCard({
            data: {
              cardId: card.id,
              amount,
              recipientEmail: email.trim(),
              paymentToken,
            },
          }),
      });
      if (attemptIdRef.current !== myAttempt) return;
      if (out.kind === "cancelled") return;
      if (out.kind === "timeout" || out.kind === "error") {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      if (out.result.ok) {
        finish(out.result.order);
        toast.success(
          out.result.delivered
            ? "Gift card ready — code shown below and emailed."
            : out.result.charged
              ? "Payment confirmed — your code will be delivered shortly."
              : "Order placed as pending.",
        );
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
        setBusyMode(null);
      }
    }
  };

  const payWithVenmo = async () => {
    if (inFlightRef.current) return;
    if (!ensureReadyToPay()) return;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("venmo");

    try {
      const reserved = await withPaymentTimeout(
        reserveGiftCardOrder({
          data: { cardId: card.id, amount, recipientEmail: email.trim() },
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!reserved.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      const recipient = reserved.recipient || DEFAULT_VENMO_RECIPIENT;
      const fallbackParams = new URLSearchParams({
        txn: "pay",
        recipients: recipient,
        amount: amountString(reserved.order.amount_cents),
        note: `${card.name} Gift Card ($${amount}) for ${email.trim()}`,
      });
      const url = reserved.venmoUrl || `https://venmo.com/?${fallbackParams.toString()}`;
      setVenmoPayLink(url);
      setPendingRecipient(`@${recipient}`);
      finish(reserved.order);
      toast.success("Order placed — tap Open Venmo to finish your payment.");
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  };

  const copyCode = async () => {
    if (!order?.code) return;
    try {
      await navigator.clipboard.writeText(order.code);
      setCopied(true);
      toast.success("Code copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy \u2014 long-press the code to copy it");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        hideClose
        className="max-h-[88dvh] overflow-y-auto border-white/15 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-white">
              <Gift className="h-5 w-5 text-white" />
              {stage === "done" ? "Your gift card" : `${card.name} gift card`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {stage === "done"
                ? `Sent to ${order?.recipient_email ?? email}`
                : `${card.blurb} \u00b7 code delivered by email`}
            </DialogDescription>
          </DialogHeader>
          <button
            type="button"
            aria-label="Close"
            onClick={handleClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {noMethodsAvailable ? (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-white/15 bg-zinc-950 p-4 text-center text-sm text-white">
              {PAYMENTS_UNAVAILABLE_MESSAGE}
            </div>
            <button
              type="button"
              onClick={handleCloseToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : failedMessage ? (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-red-500/40 bg-zinc-950 p-4 text-center text-sm font-semibold text-white">
              {failedMessage}
            </div>
            <button
              type="button"
              onClick={handleCloseToFeed}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : stage === "done" && order ? (
          <div className="space-y-4">
            <div className={`rounded-2xl bg-gradient-to-br ${card.face} p-5 text-white shadow-lg`}>
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs uppercase tracking-widest text-white/70">Gift card</p>
                  <p className="font-display text-2xl">{card.name}</p>
                </div>
                <span className="text-3xl">{card.emoji}</span>
              </div>
              <p className="mt-6 font-mono text-2xl tracking-wider">
                {formatUsd(order.amount_cents)}
              </p>
            </div>

            {order.code ? (
              <div className="rounded-xl border border-white/15 bg-zinc-950 p-4">
                <p className="text-xs uppercase tracking-wide text-white/60">Redemption code</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="break-all font-mono text-base font-bold text-white">
                    {order.code}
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
                {order.redemption_url ? (
                  <a
                    href={order.redemption_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-sm text-white underline"
                  >
                    Redeem on {card.name} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-white/15 bg-zinc-950 p-4 text-sm text-white/80">
                <p className="font-semibold text-white">Order placed — code on the way</p>
                <p>
                  {venmoPayLink
                    ? providerLive === false
                      ? `Complete your ${formatUsd(order.amount_cents)} Venmo payment to ${pendingRecipient}. Your order is saved as pending and will be emailed once confirmed.`
                      : `Complete your ${formatUsd(order.amount_cents)} Venmo payment to ${pendingRecipient}. Once confirmed, your code is emailed and appears under “My Gift Cards”.`
                    : `Your ${card.name} order (${formatUsd(order.amount_cents)}) is recorded. Your code will appear under “My Gift Cards” and be sent to ${order.recipient_email}.`}
                </p>
                {venmoPayLink ? (
                  <a
                    href={venmoPayLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white"
                  >
                    <Wallet className="h-4 w-4" />
                    Open Venmo
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                ) : null}
              </div>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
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
                    disabled={busy}
                    onClick={() => setAmount(value)}
                    className={`rounded-xl border py-3 text-sm font-bold disabled:opacity-50 ${
                      amount === value
                        ? "border-white bg-white text-black"
                        : "border-white/20 bg-zinc-950 text-white"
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
                className="w-full rounded-lg border border-white/20 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
              />
              <p className="mt-1 text-xs text-white/60">
                The code is emailed here. Send it to a friend to gift it.
              </p>
            </div>

            <div className="rounded-xl border border-white/15 bg-zinc-950 p-3 text-sm">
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

            {error ? <p className="text-sm text-red-400">{error}</p> : null}

            {busy && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-zinc-950 px-3 py-2.5 text-sm text-white">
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

            <div className="space-y-2">
              {venmoAvailable && (
                <button
                  type="button"
                  disabled={busy || !emailOk}
                  onClick={() => void payWithVenmo()}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#3D95CE] text-sm font-bold text-white disabled:opacity-50"
                >
                  {busyMode === "venmo" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  {busyMode === "venmo" ? "Processing..." : "Pay with Venmo"}
                </button>
              )}

              <button
                type="button"
                disabled={busy || !emailOk}
                onClick={() => void payWithGooglePay()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-black disabled:opacity-50"
              >
                {busyMode === "gpay" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Wallet className="h-4 w-4" />
                )}
                {busyMode === "gpay" ? "Processing..." : "Pay with Google Pay"}
              </button>
            </div>

            <p className="text-[11px] leading-relaxed text-white/60">
              Gift cards are issued by the retailer and can&apos;t be returned once the code is
              revealed. Codes are masked in your order history until you open them.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
