import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, ExternalLink, Gift, Loader2, Sparkles, Wallet, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatUsd, isEmail, type GiftCardOrder } from "@/lib/giftcards";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { payWithGooglePayFlow } from "@/lib/walletPay";
import { redeemCode } from "@/lib/codes";
import {
  SUBSCRIPTION_GIFT_MONTHS,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import {
  purchaseSubscriptionGiftWithGooglePay,
  reserveSubscriptionGiftOrder,
  subscriptionGiftCheckoutStatus,
} from "@/lib/subscriptionGiftCards.functions";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type Props = {
  /** The Coolerup subscription gift card being bought. `null` closes the sheet. */
  card: SubscriptionGiftCard | null;
  /** Optional pre-selected duration (1, 3, or 12 months). */
  initialMonths?: SubscriptionGiftMonths | null;
  /** If provided, opens directly on a completed code receipt. */
  completedOrder?: GiftCardOrder | null;
  handle: string | null;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

/**
 * Coolerup Subscription Gift Card checkout.
 *
 * Payment options: Venmo and Google Pay ONLY. Zero Stripe code.
 * Enforces a 10-second timeout, always-working X / Close button, double-tap
 * protection, and an unavailable fallback.
 */
export function SubscriptionGiftCardSheet({
  card,
  initialMonths,
  completedOrder,
  handle,
  onClose,
  onPurchased,
  onSignIn,
}: Props) {
  const open = Boolean(card || completedOrder);
  const [months, setMonths] = useState<SubscriptionGiftMonths>(1);
  const [email, setEmail] = useState("");
  const [busyMode, setBusyMode] = useState<"gpay" | "venmo" | "redeem" | null>(null);
  const [checking, setChecking] = useState(false);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [error, setError] = useState<string | null>(null);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [venmoPayLink, setVenmoPayLink] = useState<string | null>(null);
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [redeemed, setRedeemed] = useState(false);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusyMode(null);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setMonths(initialMonths ?? 1);
    setError(null);
    setFailedMessage(null);
    setBusyMode(null);
    setCopied(false);
    setRedeemed(false);
    setVenmoPayLink(null);
    setVenmoRecipient(null);
    setOrder(completedOrder ?? null);
    setChecking(true);

    let alive = true;
    const statusPromise = withPaymentTimeout(
      Promise.all([
        googlePayDiagnose().catch(
          (): GooglePayDiagnosis => ({ ready: false, reason: "unsupported" }),
        ),
        subscriptionGiftCheckoutStatus().catch(() => ({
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
        setVenmoAvailable(status?.venmoConfigured !== false);
        if (status?.venmoRecipient) {
          setVenmoRecipient(`@${status.venmoRecipient}`);
        }
      })
      .catch(() => {
        if (!alive) return;
        setGpDiag({ ready: false, reason: "unsupported" });
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, [open, card, initialMonths, completedOrder]);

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

  if (!open) return null;

  const activeCard = card;
  const priceCents = activeCard ? (subscriptionGiftPriceCents(activeCard.planId, months) ?? 0) : 0;
  const emailOk = isEmail(email);
  const busy = busyMode !== null;
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !order && !checking && !venmoAvailable && !googlePayReady;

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

  const ensureReadyToPay = (): boolean => {
    if (!activeCard) return false;
    setError(null);
    setFailedMessage(null);
    if (!handle) {
      toast.error("Sign in to buy a Coolerup gift card");
      onSignIn?.();
      return false;
    }
    if (!emailOk) {
      setError("Enter a valid email address for your receipt.");
      return false;
    }
    return true;
  };

  const payWithGooglePay = async () => {
    if (inFlightRef.current) return;
    if (!ensureReadyToPay() || !activeCard) return;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("gpay");

    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `${activeCard.name} · ${subscriptionGiftDurationLabel(months)}`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          purchaseSubscriptionGiftWithGooglePay({
            data: {
              planId: activeCard.planId,
              months,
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
        setOrder(out.result.order);
        onPurchased?.(out.result.order);
        toast.success("Your Coolerup code is ready!");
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
    if (!ensureReadyToPay() || !activeCard) return;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("venmo");

    try {
      const res = await withPaymentTimeout(
        reserveSubscriptionGiftOrder({
          data: {
            planId: activeCard.planId,
            months,
            recipientEmail: email.trim(),
          },
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      setOrder(res.order);
      setVenmoPayLink(res.venmoUrl);
      setVenmoRecipient(`@${res.recipient}`);
      onPurchased?.(res.order);
      toast.success("Order saved — tap Open Venmo to finish your payment.");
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
      toast.success("Coolerup code copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy — highlight and copy the code manually");
    }
  };

  const handleRedeemNow = async () => {
    if (!order?.code || inFlightRef.current) return;
    if (!handle) {
      toast.error("Sign in to redeem this code");
      onSignIn?.();
      return;
    }
    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusyMode("redeem");
    setError(null);
    try {
      const res = await withPaymentTimeout(redeemCode(order.code, handle), PAYMENT_TIMEOUT_MS);
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      setRedeemed(true);
      toast.success(
        `${res.planLabel} unlocked for ${res.months} ${res.months === 1 ? "month" : "months"}!`,
      );
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusyMode(null);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && handleClose()}>
      <DialogContent
        hideClose
        className="max-h-[90dvh] overflow-y-auto border-white/15 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-white">
              <Gift className="h-5 w-5 text-white" />
              {order
                ? order.code
                  ? "Your Coolerup Code"
                  : "Gift Card Order Placed"
                : `${activeCard?.name ?? "Coolerup"} Gift Card`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {order
                ? order.code
                  ? "Single-use Coolerup subscription code — redeem it now or send it to a friend."
                  : `Finish paying with Venmo (${venmoRecipient ?? "Coolerup"}) so your code can be sent to ${order.recipient_email}.`
                : "Buy a real, single-use Coolerup subscription code. No auto-renewal."}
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
        ) : order ? (
          <div className="space-y-4">
            <div
              className={`rounded-2xl bg-gradient-to-br ${
                activeCard?.face ?? "from-fuchsia-600 via-purple-700 to-indigo-900"
              } p-5 text-white shadow-lg`}
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-widest text-white/75">
                    Coolerup Subscription Code
                  </p>
                  <p className="mt-0.5 font-display text-xl font-bold">{order.card_name}</p>
                </div>
                <span className="text-3xl">{activeCard?.emoji ?? "🎟️"}</span>
              </div>
              <p className="mt-5 font-mono text-xl font-bold tracking-wider">
                {formatUsd(order.amount_cents)}
              </p>
            </div>

            {order.code ? (
              <div className="rounded-xl border border-white/15 bg-zinc-950 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-white/60">
                  Your redeemable code
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-white/15 bg-black px-3 py-2.5">
                  <code className="break-all font-mono text-base font-bold tracking-wide text-white">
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

                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={busy || redeemed}
                    onClick={() => void handleRedeemNow()}
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-black disabled:opacity-50"
                  >
                    {busyMode === "redeem" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {redeemed ? "Redeemed on your account" : "Redeem on my account"}
                  </button>
                  <Link
                    to="/redeem"
                    onClick={handleClose}
                    className="flex h-10 items-center justify-center rounded-xl border border-white/25 bg-black px-3 text-xs font-bold text-white"
                  >
                    Open /redeem
                  </Link>
                </div>

                <p className="mt-2.5 text-xs text-white/60">
                  Want to gift this? Copy the code above and send it to a friend — they can enter it
                  at <span className="font-mono text-white">/redeem</span> or Settings →
                  Subscriptions.
                </p>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-white/15 bg-zinc-950 p-4 text-sm text-white/80">
                <p className="font-semibold text-white">Order saved as pending</p>
                <p>
                  Complete your {formatUsd(order.amount_cents)} Venmo payment
                  {venmoRecipient ? ` to ${venmoRecipient}` : ""}. Once confirmed, your single-use
                  code will appear under <span className="font-medium text-white">My Gift Cards</span>{" "}
                  and be sent to {order.recipient_email}.
                </p>
                {venmoPayLink && (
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
                )}
              </div>
            )}

            {error ? <p className="text-sm text-red-400">{error}</p> : null}

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
            >
              Close
            </button>
          </div>
        ) : activeCard ? (
          <div className="space-y-4">
            {/* Branded card preview */}
            <div
              className={`rounded-2xl bg-gradient-to-br ${activeCard.face} p-4 text-white shadow-md`}
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/80">
                    Coolerup Gift Card
                  </span>
                  <p className="font-display text-2xl font-extrabold">{activeCard.name}</p>
                </div>
                <span className="text-3xl">{activeCard.emoji}</span>
              </div>
              <ul className="mt-3 space-y-1 text-xs text-white/90">
                {activeCard.perks.map((perk) => (
                  <li key={perk} className="flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 shrink-0 text-white" />
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Duration picker */}
            <div>
              <p className="mb-2 text-sm font-semibold text-white">Choose subscription length</p>
              <div className="grid grid-cols-3 gap-2">
                {SUBSCRIPTION_GIFT_MONTHS.map((m) => {
                  const cents = subscriptionGiftPriceCents(activeCard.planId, m) ?? 0;
                  const selected = months === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      disabled={busy}
                      onClick={() => setMonths(m)}
                      className={`rounded-xl border px-2 py-3 text-center disabled:opacity-50 ${
                        selected
                          ? "border-white bg-white text-black"
                          : "border-white/20 bg-zinc-950 text-white"
                      }`}
                    >
                      <span className="block text-xs font-semibold">
                        {subscriptionGiftDurationLabel(m)}
                      </span>
                      <span className="mt-0.5 block font-display text-lg font-extrabold">
                        {formatUsd(cents)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Receipt email */}
            <div>
              <label
                htmlFor="sub-gift-email"
                className="mb-1 block text-sm font-semibold text-white"
              >
                Receipt &amp; gift email
              </label>
              <input
                id="sub-gift-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-white/20 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
              />
              <p className="mt-1 text-xs text-white/60">
                Your order is saved in My Gift Cards and delivered to this email.
              </p>
            </div>

            {/* Order summary */}
            <div className="rounded-xl border border-white/15 bg-zinc-950 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-white/70">
                  {activeCard.name} · {subscriptionGiftDurationLabel(months)}
                </span>
                <span className="font-semibold text-white">{formatUsd(priceCents)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-white/70">Fees · auto-renew</span>
                <span className="font-semibold text-white">$0.00 · None</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t border-white/15 pt-2">
                <span className="font-semibold text-white">Total today</span>
                <span className="font-display text-lg font-bold text-white">
                  {formatUsd(priceCents)}
                </span>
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
              Each code is single-use, never auto-renews, and adds its months on top of any active
              plan once payment is confirmed.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
