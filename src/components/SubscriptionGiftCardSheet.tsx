import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, CreditCard, Gift, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  googlePayDiagnose,
  requestGooglePay,
  type GooglePayReason,
} from "@/lib/googlepay";
import { formatUsd, isEmail, type GiftCardOrder } from "@/lib/giftcards";
import { redeemCode } from "@/lib/codes";
import {
  SUBSCRIPTION_GIFT_MONTHS,
  subscriptionGiftDurationLabel,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import {
  createSubscriptionGiftCheckout,
  purchaseSubscriptionGiftWithGooglePay,
  subscriptionGiftCheckoutStatus,
} from "@/lib/subscriptionGiftCards.functions";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

type Props = {
  /** The Coolerup subscription gift card being bought. `null` closes the sheet. */
  card: SubscriptionGiftCard | null;
  /** Optional pre-selected duration (1, 3, or 12 months). */
  initialMonths?: SubscriptionGiftMonths | null;
  /** If provided, opens directly on the completed code receipt (e.g. after Stripe Checkout). */
  completedOrder?: GiftCardOrder | null;
  handle: string | null;
  onClose: () => void;
  onPurchased?: (order: GiftCardOrder) => void;
  onSignIn?: () => void;
};

function GoogleG({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.1 24.5c0-1.6-.1-2.8-.4-4.1H24v7.8h12c-.2 2-1.5 5-4.4 7l6.7 5.2c4-3.7 6.8-9.1 6.8-15.9z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.9 0 10.9-1.9 14.5-5.3l-6.9-5.4c-1.9 1.3-4.4 2.2-7.6 2.2-5.8 0-10.7-3.8-12.5-9.1l-7.1 5.5C8 41.1 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.5 28.4c-.5-1.4-.8-2.9-.8-4.4s.3-3 .7-4.4l-7.1-5.5C2.8 17 2 20.4 2 24s.8 7 2.3 9.9l7.2-5.5z"
      />
      <path
        fill="#EA4335"
        d="M24 10.5c4.1 0 6.9 1.8 8.5 3.3l6.1-6C34.9 4.3 29.9 2 24 2 15.4 2 8 6.9 4.3 14.1l7.1 5.5c1.8-5.3 6.7-9.1 12.6-9.1z"
      />
    </svg>
  );
}

function gpayHint(reason: GooglePayReason): string {
  switch (reason) {
    case "script-blocked":
      return "Google Pay couldn't load — an ad blocker may be blocking pay.google.com. Pay by card above instead.";
    case "no-wallet":
      return "No Google Pay wallet found on this device — pay by card above instead.";
    default:
      return "";
  }
}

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
  const [busyMode, setBusyMode] = useState<"stripe" | "gpay" | "redeem" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [stripeLive, setStripeLive] = useState<boolean | null>(null);
  const [gpayReady, setGpayReady] = useState(false);
  const [gpayReason, setGpayReason] = useState<GooglePayReason>("no-api");
  const [copied, setCopied] = useState(false);
  const [redeemed, setRedeemed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMonths(initialMonths ?? 1);
    setError(null);
    setBusyMode(null);
    setCopied(false);
    setRedeemed(false);
    setOrder(completedOrder ?? null);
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

    googlePayDiagnose().then((d) => {
      if (!alive) return;
      setGpayReady(d.ready);
      setGpayReason(d.reason);
    });

    if (handle) {
      subscriptionGiftCheckoutStatus()
        .then((s) => {
          if (alive) setStripeLive(s.stripeConfigured);
        })
        .catch(() => {
          if (alive) setStripeLive(null);
        });
    }

    return () => {
      alive = false;
    };
  }, [open, handle]);

  if (!open) return null;

  const activeCard = card;
  const priceCents = activeCard ? (subscriptionGiftPriceCents(activeCard.planId, months) ?? 0) : 0;
  const priceUsd = priceCents / 100;
  const emailOk = isEmail(email);
  const busy = busyMode !== null;

  const payWithStripeCheckout = async () => {
    if (!activeCard) return;
    setError(null);
    if (!handle) {
      toast.error("Sign in to buy a Coolerup gift card");
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid email address for your receipt.");
      return;
    }
    setBusyMode("stripe");
    try {
      const res = await createSubscriptionGiftCheckout({
        data: {
          planId: activeCard.planId,
          months,
          recipientEmail: email.trim(),
          returnPath: "/?tab=shop",
        },
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      window.location.assign(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start checkout.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithGoogle = async () => {
    if (!activeCard) return;
    setError(null);
    if (!handle) {
      toast.error("Sign in to buy a Coolerup gift card");
      onSignIn?.();
      return;
    }
    if (!emailOk) {
      setError("Enter a valid email address for your receipt.");
      return;
    }
    setBusyMode("gpay");
    try {
      const result = await requestGooglePay(
        priceUsd,
        `${activeCard.name} Code (${subscriptionGiftDurationLabel(months)}) · Coolerup`,
      );
      if (!result.ok) {
        if (result.reason === "cancelled") return;
        if (result.reason === "unavailable") {
          setError("Google Pay isn't available here — pay with Card instead.");
          return;
        }
        setError(result.message ?? "Google Pay couldn't complete that payment.");
        return;
      }

      const purchase = await purchaseSubscriptionGiftWithGooglePay({
        data: {
          planId: activeCard.planId,
          months,
          recipientEmail: email.trim(),
          paymentToken: result.token,
        },
      });
      if (!purchase.ok) {
        setError(purchase.message);
        return;
      }
      setOrder(purchase.order);
      onPurchased?.(purchase.order);
      toast.success(`${activeCard.name} code ready!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That payment couldn't be completed.");
    } finally {
      setBusyMode(null);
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
    if (!order?.code) return;
    if (!handle) {
      toast.error("Sign in to redeem this code");
      onSignIn?.();
      return;
    }
    setBusyMode("redeem");
    setError(null);
    try {
      const res = await redeemCode(order.code, handle);
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      setRedeemed(true);
      toast.success(
        `${res.planLabel} unlocked for ${res.months} ${res.months === 1 ? "month" : "months"}!`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not redeem code.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusyMode(null);
    }
  };

  const hint = !gpayReady ? gpayHint(gpayReason) : "";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-primary" />
            {order ? "Your Coolerup Code" : `${activeCard?.name ?? "Coolerup"} Gift Card`}
          </DialogTitle>
          <DialogDescription>
            {order
              ? "Single-use Coolerup subscription code — redeem it now or send it to a friend."
              : "Buy a real, single-use Coolerup subscription code. No auto-renewal."}
          </DialogDescription>
        </DialogHeader>

        {order ? (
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

            {order.code && (
              <div className="rounded-xl border bg-card p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Your redeemable code
                </p>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-secondary px-3 py-2.5">
                  <code className="break-all font-mono text-base font-bold tracking-wide">
                    {order.code}
                  </code>
                  <Button size="sm" variant="outline" onClick={copyCode} type="button">
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    className="flex-1 gap-1.5"
                    disabled={busy || redeemed}
                    onClick={() => void handleRedeemNow()}
                  >
                    {busyMode === "redeem" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {redeemed ? "Redeemed on your account" : "Redeem on my account"}
                  </Button>
                  <Button type="button" variant="outline" asChild>
                    <Link to="/redeem" onClick={onClose}>
                      Open /redeem
                    </Link>
                  </Button>
                </div>

                <p className="mt-2.5 text-xs text-muted-foreground">
                  Want to gift this? Copy the code above and send it to a friend — they can enter it
                  at <span className="font-mono text-foreground">/redeem</span> or Settings →
                  Subscriptions.
                </p>
              </div>
            )}

            {error ? <p className="text-sm text-destructive">{error}</p> : null}

            <Button className="w-full" variant="secondary" onClick={onClose}>
              Done
            </Button>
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
              <p className="mb-2 text-sm font-semibold">Choose subscription length</p>
              <div className="grid grid-cols-3 gap-2">
                {SUBSCRIPTION_GIFT_MONTHS.map((m) => {
                  const cents = subscriptionGiftPriceCents(activeCard.planId, m) ?? 0;
                  const selected = months === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMonths(m)}
                      className={`rounded-xl border px-2 py-3 text-center transition-colors ${
                        selected
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-card hover:border-primary/50"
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
              <label htmlFor="sub-gift-email" className="mb-1 block text-sm font-semibold">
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
                className="w-full rounded-lg border bg-card px-3 py-2 text-sm outline-none focus:border-primary"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                Your code appears immediately after checkout and is saved in My Gift Cards.
              </p>
            </div>

            {/* Order summary */}
            <div className="rounded-xl border bg-card p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">
                  {activeCard.name} · {subscriptionGiftDurationLabel(months)}
                </span>
                <span className="font-semibold">{formatUsd(priceCents)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-muted-foreground">Fees · auto-renew</span>
                <span className="font-semibold">$0.00 · None</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t pt-2">
                <span className="font-semibold">Total today</span>
                <span className="font-display text-lg font-bold">{formatUsd(priceCents)}</span>
              </div>
            </div>

            {error ? <p className="text-sm text-destructive">{error}</p> : null}

            {/* Primary: Hosted Stripe Checkout */}
            <Button
              type="button"
              className="h-12 w-full gap-2 text-sm font-bold"
              disabled={busy || !emailOk}
              onClick={() => void payWithStripeCheckout()}
            >
              {busyMode === "stripe" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CreditCard className="h-4 w-4" />
              )}
              {busyMode === "stripe"
                ? "Opening checkout…"
                : `Pay ${formatUsd(priceCents)} with Card`}
            </Button>

            {/* Secondary: Google Pay */}
            <button
              type="button"
              onClick={() => void payWithGoogle()}
              disabled={busy || !emailOk}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-black text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyMode === "gpay" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <GoogleG className="h-4 w-4" />
              )}
              <span>
                {busyMode === "gpay"
                  ? "Processing…"
                  : `Pay ${formatUsd(priceCents)} with Google Pay`}
              </span>
            </button>

            {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
            {stripeLive === false ? (
              <p className="text-xs text-muted-foreground">
                Live payments aren&apos;t connected on this deployment yet, so codes can only be
                issued once payment checkout is enabled.
              </p>
            ) : null}

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Codes are generated only after payment succeeds. Each code is single-use, never
              auto-renews, and adds its months on top of any active plan.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
