import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Check,
  Copy,
  ExternalLink,
  Gift,
  Loader2,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { redeemCode } from "@/lib/codes";
import { formatUsd, isEmail, type GiftCardOrder } from "@/lib/giftcards";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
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
import { payWithGooglePayFlow } from "@/lib/walletPay";

type Props = {
  /** The Coolerup subscription gift card being bought. `null` closes the sheet. */
  card: SubscriptionGiftCard | null;
  /** Optional pre-selected duration (1, 3, or 12 months). */
  initialMonths?: SubscriptionGiftMonths | null;
  /** If provided, opens directly on a completed code receipt. */
  completedOrder?: GiftCardOrder | null;
  handle: string | null;
  userId?: string | null | undefined;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

/**
 * Coolerup Subscription Gift Card checkout (Venmo + Google Pay only, no Stripe).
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
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<"venmo" | "gpay" | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [venmoAvailable, setVenmoAvailable] = useState<boolean>(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [reservedVenmo, setReservedVenmo] = useState<{
    order: GiftCardOrder;
    venmoUrl: string;
    recipient: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [redeemed, setRedeemed] = useState(false);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setBusy(null);
      setRedeeming(false);
      return;
    }
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setMonths(initialMonths ?? 1);
    setError(null);
    setBusy(null);
    setRedeeming(false);
    setCopied(false);
    setRedeemed(false);
    setReservedVenmo(null);
    setOrder(completedOrder ?? null);
    setChecking(true);

    let alive = true;
    withPaymentTimeout(
      Promise.all([
        subscriptionGiftCheckoutStatus().catch(() => ({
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
  }, [open, card, initialMonths, completedOrder]);

  if (!open) return null;

  const activeCard = card;
  const priceCents = activeCard ? (subscriptionGiftPriceCents(activeCard.planId, months) ?? 0) : 0;
  const trimmedEmail = email.trim().toLowerCase();
  const emailOk = isEmail(trimmedEmail);
  const googlePayReady = Boolean(gpDiag?.ready);
  const noMethodsAvailable = !checking && !venmoAvailable && !googlePayReady;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(null);
    setRedeeming(false);
    setError(null);
    onClose();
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
    setRedeeming(true);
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
        setRedeeming(false);
      }
    }
  };

  async function payWithVenmo() {
    if (!activeCard || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid receipt email address first");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("venmo");
    setError(null);

    try {
      const res = await withPaymentTimeout(
        reserveSubscriptionGiftOrder({
          data: { planId: activeCard.planId, months, recipientEmail: trimmedEmail },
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
      toast.success("Order placed — complete your Venmo payment");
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
    if (!activeCard || inFlightRef.current) return;
    if (!handle) {
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid receipt email address first");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setBusy("gpay");
    setError(null);

    try {
      const out = await payWithGooglePayFlow({
        amountUsd: priceCents / 100,
        label: `${activeCard.name} (${subscriptionGiftDurationLabel(months)})`,
        timeoutMs: PAYMENT_TIMEOUT_MS,
        execute: ({ paymentToken }) =>
          purchaseSubscriptionGiftWithGooglePay({
            data: {
              planId: activeCard.planId,
              months,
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
      setOrder(out.result.order);
      onPurchased?.(out.result.order);
      toast.success("Coolerup gift card ready!");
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
        className="max-h-[90dvh] overflow-y-auto border-white/20 bg-black text-white sm:max-w-md"
      >
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="text-left">
            <DialogTitle className="flex items-center gap-2 text-white">
              <Gift className="h-5 w-5 text-white" />
              {order?.code
                ? "Your Coolerup Code"
                : reservedVenmo
                  ? "Complete Venmo payment"
                  : `${activeCard?.name ?? "Coolerup"} Gift Card`}
            </DialogTitle>
            <DialogDescription className="text-white/70">
              {order?.code
                ? "Single-use Coolerup subscription code — redeem it now or send it to a friend."
                : reservedVenmo
                  ? `Order saved for ${reservedVenmo.order.recipient_email}`
                  : "Buy a real, single-use Coolerup subscription code. No auto-renewal."}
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

        {order?.code ? (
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

            <div className="rounded-xl border border-white/20 bg-black p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-white/60">
                Your redeemable code
              </p>
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-white/20 bg-black px-3 py-2.5">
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
                  disabled={redeeming || redeemed}
                  onClick={() => void handleRedeemNow()}
                  className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-white bg-black px-3 text-xs font-bold text-white disabled:opacity-50"
                >
                  {redeeming ? (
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
            </div>

            {error ? <p className="text-sm text-red-400">{error}</p> : null}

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
                Your order saves in My Gift Cards while waiting for payment confirmation.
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
        ) : activeCard ? (
          <div className="space-y-4">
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
                      onClick={() => setMonths(m)}
                      className={`rounded-xl border bg-black px-2 py-3 text-center text-white ${
                        selected
                          ? "border-white underline underline-offset-4"
                          : "border-white/20 text-white/75"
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
                className="w-full rounded-lg border border-white/25 bg-black px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
              />
              <p className="mt-1 text-xs text-white/60">
                Your order saves in My Gift Cards on your account.
              </p>
            </div>

            <div className="rounded-xl border border-white/20 bg-black p-3 text-sm">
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
              <ShieldCheck className="h-3.5 w-3.5" /> Each code is single-use and never auto-renews.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
