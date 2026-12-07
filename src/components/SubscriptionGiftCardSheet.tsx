import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  Check,
  Copy,
  CreditCard,
  DollarSign,
  ExternalLink,
  Gift,
  Loader2,
  Smartphone,
  Sparkles,
  Wallet,
} from "lucide-react";
import { StripeCardForm, type TokenizedCardResult } from "@/components/StripeCardForm";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatUsd, isEmail, type GiftCardOrder } from "@/lib/giftcards";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";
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
} from "@/lib/subscriptionGiftCards.functions";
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
  const [stage, setStage] = useState<"choose" | "card">("choose");
  const [busyMode, setBusyMode] = useState<
    "gpay" | "applepay" | "cashapp" | "paypal" | "venmo" | "redeem" | null
  >(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [preparedWallet, setPreparedWallet] = useState<PreparedWalletRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [venmoPayLink, setVenmoPayLink] = useState<string | null>(null);
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(null);
  const [pendingPayLabel, setPendingPayLabel] = useState<"Venmo" | "Cash App" | "PayPal">("Venmo");
  const [copied, setCopied] = useState(false);
  const [redeemed, setRedeemed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMonths(initialMonths ?? 1);
    setStage("choose");
    setError(null);
    setBusyMode(null);
    setCopied(false);
    setRedeemed(false);
    setVenmoPayLink(null);
    setVenmoRecipient(null);
    setPendingPayLabel("Venmo");
    setOrder(completedOrder ?? null);

    let alive = true;
    googlePayDiagnose()
      .then((diag) => {
        if (alive) setGpDiag(diag);
      })
      .catch(() => {
        if (alive) setGpDiag({ ready: false, reason: "unsupported" });
      });
    return () => {
      alive = false;
    };
  }, [open, card, initialMonths, completedOrder]);

  useEffect(() => {
    if (!open || !card) return;
    const cents = subscriptionGiftPriceCents(card.planId, months) ?? 0;
    if (cents <= 0) {
      setPreparedWallet(null);
      return;
    }
    let alive = true;
    void prepareStripeWalletRequest(
      cents,
      `${card.name} · ${subscriptionGiftDurationLabel(months)}`,
    ).then((prepared) => {
      if (alive) setPreparedWallet(prepared);
    });
    return () => {
      alive = false;
    };
  }, [open, card, months]);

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

  const ensureReadyToPay = (): boolean => {
    if (!activeCard) return false;
    setError(null);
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

  const executeSubGiftCharge = (args: { paymentToken?: string; paymentIntentId?: string }) =>
    purchaseSubscriptionGiftWithGooglePay({
      data: {
        planId: activeCard!.planId,
        months,
        recipientEmail: email.trim(),
        ...args,
      },
    });

  const finishSubGift = (
    res: Extract<Awaited<ReturnType<typeof purchaseSubscriptionGiftWithGooglePay>>, { ok: true }>,
  ) => {
    setOrder(res.order);
    setStage("choose");
    onPurchased?.(res.order);
    toast.success("Your Coolerup code is ready!");
  };

  const handleCardToken = async (cardResult: TokenizedCardResult) => {
    if (!ensureReadyToPay()) return;
    const res = await runWithThreeDSecure(executeSubGiftCharge, cardResult.token);
    if (!res.ok) throw new Error(res.message);
    finishSubGift(res);
  };

  const payWithGoogleWallet = async () => {
    if (!ensureReadyToPay() || !activeCard) return;
    setBusyMode("gpay");
    try {
      const out = await payWithGoogleWalletFlow({
        amountUsd: priceCents / 100,
        label: `${activeCard.name} · ${subscriptionGiftDurationLabel(months)}`,
        preparedWallet,
        execute: executeSubGiftCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishSubGift(out.result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Wallet payment failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithApplePay = async () => {
    if (!ensureReadyToPay() || !activeCard) return;
    setBusyMode("applepay");
    try {
      const out = await payWithApplePayFlow({
        preparedWallet,
        execute: executeSubGiftCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishSubGift(out.result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Apple Pay failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithAltMethod = async (method: "cashapp" | "paypal") => {
    if (!ensureReadyToPay() || !activeCard) return;
    setBusyMode(method);
    try {
      const trimmedEmail = email.trim();
      const out = await payWithAltMethodFlow({
        method,
        item: {
          kind: "sub_gift",
          planId: activeCard.planId,
          months,
          recipientEmail: trimmedEmail,
        },
        amountCents: priceCents,
        returnParams: {
          tab: "shop",
          coolerup_pay: "sub_gift",
          plan_id: activeCard.planId,
          months: String(months),
          email: trimmedEmail,
        },
        confirmIntent: (paymentIntentId) => executeSubGiftCharge({ paymentIntentId }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "direct_fallback") {
        const res = await reserveSubscriptionGiftOrder({
          data: {
            planId: activeCard.planId,
            months,
            recipientEmail: trimmedEmail,
          },
        });
        if (!res.ok) {
          setError(res.message);
          return;
        }
        setOrder(res.order);
        setVenmoPayLink(out.url);
        setPendingPayLabel(method === "cashapp" ? "Cash App" : "PayPal");
        setVenmoRecipient(method === "cashapp" ? `$${out.handle}` : `paypal.me/${out.handle}`);
        onPurchased?.(res.order);
        window.open(out.url, "_blank", "noopener,noreferrer");
        toast.success(
          `Order saved — finish sending via ${method === "cashapp" ? "Cash App" : "PayPal"} to receive your code.`,
        );
        return;
      }
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finishSubGift(out.result);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `${method === "cashapp" ? "Cash App" : "PayPal"} payment failed.`,
      );
    } finally {
      setBusyMode(null);
    }
  };

  const payWithVenmo = async () => {
    if (!ensureReadyToPay() || !activeCard) return;
    setBusyMode("venmo");
    try {
      const res = await reserveSubscriptionGiftOrder({
        data: {
          planId: activeCard.planId,
          months,
          recipientEmail: email.trim(),
        },
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setOrder(res.order);
      setVenmoPayLink(res.venmoUrl);
      setPendingPayLabel("Venmo");
      setVenmoRecipient(`@${res.recipient}`);
      onPurchased?.(res.order);
      window.open(res.venmoUrl, "_blank", "noopener,noreferrer");
      toast.success("Order saved — finish sending via Venmo to receive your code.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't place gift card order.");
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

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-primary" />
            {order
              ? order.code
                ? "Your Coolerup Code"
                : "Gift Card Order Placed"
              : `${activeCard?.name ?? "Coolerup"} Gift Card`}
          </DialogTitle>
          <DialogDescription>
            {order
              ? order.code
                ? "Single-use Coolerup subscription code — redeem it now or send it to a friend."
                : `Finish paying with ${pendingPayLabel} (${venmoRecipient ?? "Coolerup"}) so your code can be sent to ${order.recipient_email}.`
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

            {order.code ? (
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
            ) : (
              <div className="space-y-3 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
                <p className="font-semibold text-foreground">Order saved as pending</p>
                <p>
                  Complete your {formatUsd(order.amount_cents)} {pendingPayLabel} payment
                  {venmoRecipient ? ` to ${venmoRecipient}` : ""}. Once confirmed, your single-use
                  code will appear under{" "}
                  <span className="font-medium text-foreground">My Gift Cards</span> and be sent to{" "}
                  {order.recipient_email}.
                </p>
                {venmoPayLink && (
                  <Button
                    type="button"
                    className="w-full gap-2"
                    onClick={() => window.open(venmoPayLink, "_blank", "noopener,noreferrer")}
                  >
                    <Wallet className="h-4 w-4" />
                    Open {pendingPayLabel}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            )}

            {error ? <p className="text-sm text-destructive">{error}</p> : null}

            <Button className="w-full" variant="secondary" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : activeCard && stage === "card" ? (
          <div className="space-y-3">
            <StripeCardForm
              amountLabel={formatUsd(priceCents)}
              submitLabel={`Pay ${formatUsd(priceCents)}`}
              summaryText={`${activeCard.name} · ${subscriptionGiftDurationLabel(months)} · receipt to ${email.trim()}`}
              onCancel={() => {
                setError(null);
                setStage("choose");
              }}
              onToken={handleCardToken}
            />
            {error ? <p className="text-center text-xs text-destructive">{error}</p> : null}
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
                Your order is saved in My Gift Cards and delivered to this email.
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

            <div className="space-y-2">
              <Button
                type="button"
                className="h-12 w-full gap-2 text-sm font-bold"
                disabled={busy || !emailOk}
                onClick={() => {
                  if (!ensureReadyToPay()) return;
                  setStage("card");
                }}
              >
                <CreditCard className="h-4 w-4" />
                Pay {formatUsd(priceCents)} with Card
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-black text-xs font-bold text-white hover:bg-zinc-900 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
                  disabled={busy || !emailOk}
                  onClick={() => void payWithApplePay()}
                >
                  {busyMode === "applepay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Smartphone className="h-4 w-4" />
                  )}
                  Apple Pay
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-zinc-900 text-xs font-bold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                  disabled={busy || !emailOk}
                  onClick={() => void payWithGoogleWallet()}
                >
                  {busyMode === "gpay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  Google Wallet
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-[#00D632] text-xs font-bold text-white hover:bg-[#00be2c]"
                  disabled={busy || !emailOk}
                  onClick={() => void payWithAltMethod("cashapp")}
                >
                  {busyMode === "cashapp" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <DollarSign className="h-4 w-4" />
                  )}
                  Cash App
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  className="h-11 gap-1.5 bg-[#0070BA] text-xs font-bold text-white hover:bg-[#005ea6]"
                  disabled={busy || !emailOk}
                  onClick={() => void payWithAltMethod("paypal")}
                >
                  {busyMode === "paypal" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Banknote className="h-4 w-4" />
                  )}
                  PayPal
                </Button>
              </div>

              <Button
                type="button"
                variant="outline"
                className="h-11 w-full gap-2 text-sm font-semibold"
                disabled={busy || !emailOk}
                onClick={() => void payWithVenmo()}
              >
                {busyMode === "venmo" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {busyMode === "venmo" ? "Opening Venmo…" : "Pay with Venmo"}
              </Button>
            </div>

            {gpDiag && !gpDiag.ready && !preparedWallet && (
              <p className="text-center text-[11px] text-muted-foreground">
                {gpDiag.reason === "script-blocked"
                  ? "Google Wallet is blocked in this browser — use Card, Apple Pay, Cash App, PayPal, or Venmo."
                  : "Pay with Card, Cash App, PayPal, or Venmo from any browser."}
              </p>
            )}

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Each code is single-use, never auto-renews, and adds its months on top of any active
              plan once payment is confirmed.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
