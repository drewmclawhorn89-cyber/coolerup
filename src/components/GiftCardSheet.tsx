import { useEffect, useState } from "react";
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
import { giftCardStatus, purchaseGiftCard, reserveGiftCardOrder } from "@/lib/giftcards.functions";
import {
  formatUsd,
  giftCardPriceCents,
  isEmail,
  type GiftCardBrand,
  type GiftCardOrder,
} from "@/lib/giftcards";
import { googlePayDiagnose, type GooglePayDiagnosis } from "@/lib/googlepay";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import { DEFAULT_VENMO_RECIPIENT, amountString } from "@/lib/venmo";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";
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
 * Choose an amount and delivery email, then pay via Card (Stripe PaymentIntent),
 * Google Wallet, or Venmo (never Stripe Hosted Checkout).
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
  const [stage, setStage] = useState<"choose" | "card" | "done">("choose");
  const [busyMode, setBusyMode] = useState<
    "gpay" | "applepay" | "cashapp" | "paypal" | "venmo" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<GiftCardOrder | null>(null);
  const [providerLive, setProviderLive] = useState<boolean | null>(null);
  const [gpDiag, setGpDiag] = useState<GooglePayDiagnosis | null>(null);
  const [preparedWallet, setPreparedWallet] = useState<PreparedWalletRequest | null>(null);
  const [venmoPayLink, setVenmoPayLink] = useState<string | null>(null);
  const [pendingPayLabel, setPendingPayLabel] = useState<"Venmo" | "Cash App" | "PayPal">("Venmo");
  const [pendingRecipient, setPendingRecipient] = useState<string>(`@${DEFAULT_VENMO_RECIPIENT}`);
  const [copied, setCopied] = useState(false);

  // Reset for each new card.
  useEffect(() => {
    if (!open || !card) return;
    const preferred =
      initialAmount && card.amounts.includes(initialAmount)
        ? initialAmount
        : (card.amounts[1] ?? card.amounts[0] ?? 25);
    setAmount(preferred);
    setStage("choose");
    setError(null);
    setOrder(null);
    setVenmoPayLink(null);
    setPendingPayLabel("Venmo");
    setPendingRecipient(`@${DEFAULT_VENMO_RECIPIENT}`);
    setBusyMode(null);
    setCopied(false);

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
  }, [open, card, initialAmount]);

  useEffect(() => {
    if (!open || !card) return;
    const cents = giftCardPriceCents(card.id, amount) ?? 0;
    if (cents <= 0) {
      setPreparedWallet(null);
      return;
    }
    let alive = true;
    void prepareStripeWalletRequest(cents, `${card.name} $${amount}`).then((prepared) => {
      if (alive) setPreparedWallet(prepared);
    });
    return () => {
      alive = false;
    };
  }, [open, card, amount]);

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

  useEffect(() => {
    if (!open) return;
    let alive = true;
    giftCardStatus()
      .then((s) => {
        if (!alive) return;
        setProviderLive(s.providerConfigured);
      })
      .catch(() => {
        if (!alive) return;
        setProviderLive(null);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!card) return null;

  const priceCents = giftCardPriceCents(card.id, amount) ?? 0;
  const emailOk = isEmail(email);
  const busy = busyMode !== null;

  const finish = (next: GiftCardOrder) => {
    setOrder(next);
    setStage("done");
    onPurchased?.(next);
  };

  const ensureReadyToPay = (): boolean => {
    setError(null);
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

  const executeGiftCharge = (args: { paymentToken?: string; paymentIntentId?: string }) =>
    purchaseGiftCard({
      data: {
        cardId: card.id,
        amount,
        recipientEmail: email.trim(),
        ...args,
      },
    });

  const notifyAndFinish = (
    res: Extract<Awaited<ReturnType<typeof purchaseGiftCard>>, { ok: true }>,
  ) => {
    finish(res.order);
    toast.success(
      res.delivered
        ? "Gift card ready — code shown below and emailed."
        : res.charged
          ? "Payment confirmed — your code will be delivered shortly."
          : "Order placed as pending.",
    );
  };

  const handleCardToken = async (cardResult: TokenizedCardResult) => {
    if (!ensureReadyToPay()) return;
    const res = await runWithThreeDSecure(executeGiftCharge, cardResult.token);
    if (!res.ok) throw new Error(res.message);
    notifyAndFinish(res);
  };

  const payWithGoogleWallet = async () => {
    if (!ensureReadyToPay()) return;
    setBusyMode("gpay");
    try {
      const out = await payWithGoogleWalletFlow({
        amountUsd: priceCents / 100,
        label: `${card.name} $${amount}`,
        preparedWallet,
        execute: executeGiftCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        notifyAndFinish(out.result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Wallet payment failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithApplePay = async () => {
    if (!ensureReadyToPay()) return;
    setBusyMode("applepay");
    try {
      const out = await payWithApplePayFlow({
        preparedWallet,
        execute: executeGiftCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        notifyAndFinish(out.result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Apple Pay failed.");
    } finally {
      setBusyMode(null);
    }
  };

  const payWithAltMethod = async (method: "cashapp" | "paypal") => {
    if (!ensureReadyToPay()) return;
    setBusyMode(method);
    try {
      const trimmedEmail = email.trim();
      const out = await payWithAltMethodFlow({
        method,
        item: { kind: "gift_card", cardId: card.id, amount, recipientEmail: trimmedEmail },
        amountCents: priceCents,
        returnParams: {
          tab: "shop",
          coolerup_pay: "gift_card",
          card_id: card.id,
          amount: String(amount),
          email: trimmedEmail,
        },
        confirmIntent: (paymentIntentId) => executeGiftCharge({ paymentIntentId }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "direct_fallback") {
        const reserved = await reserveGiftCardOrder({
          data: { cardId: card.id, amount, recipientEmail: trimmedEmail },
        });
        if (!reserved.ok) {
          setError(reserved.message);
          return;
        }
        setVenmoPayLink(out.url);
        setPendingPayLabel(method === "cashapp" ? "Cash App" : "PayPal");
        setPendingRecipient(method === "cashapp" ? `$${out.handle}` : `paypal.me/${out.handle}`);
        finish(reserved.order);
        window.open(out.url, "_blank", "noopener,noreferrer");
        toast.success(
          `Order placed — finish sending via ${method === "cashapp" ? "Cash App" : "PayPal"}, then we'll email your code.`,
        );
        return;
      }
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        notifyAndFinish(out.result);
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
    if (!ensureReadyToPay()) return;
    setBusyMode("venmo");
    try {
      const reserved = await reserveGiftCardOrder({
        data: { cardId: card.id, amount, recipientEmail: email.trim() },
      });
      if (!reserved.ok) {
        setError(reserved.message);
        return;
      }
      const venmoParams = new URLSearchParams({
        txn: "pay",
        recipients: DEFAULT_VENMO_RECIPIENT,
        amount: amountString(reserved.order.amount_cents),
        note: `${card.name} Gift Card ($${amount}) for ${email.trim()}`,
      });
      const url = `https://venmo.com/?${venmoParams.toString()}`;
      setVenmoPayLink(url);
      setPendingPayLabel("Venmo");
      setPendingRecipient(`@${DEFAULT_VENMO_RECIPIENT}`);
      finish(reserved.order);
      window.open(url, "_blank", "noopener,noreferrer");
      toast.success("Order placed — send your Venmo payment, then we'll email your code.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't place that order.");
    } finally {
      setBusyMode(null);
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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gift className="h-5 w-5 text-primary" />
            {stage === "done" ? "Your gift card" : `${card.name} gift card`}
          </DialogTitle>
          <DialogDescription>
            {stage === "done"
              ? `Sent to ${order?.recipient_email ?? email}`
              : `${card.blurb} \u00b7 code delivered by email`}
          </DialogDescription>
        </DialogHeader>

        {stage === "done" && order ? (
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
              <div className="rounded-xl border bg-card p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  Redemption code
                </p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="break-all font-mono text-base font-bold">{order.code}</code>
                  <Button size="sm" variant="outline" onClick={copyCode}>
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
                {order.redemption_url ? (
                  <a
                    href={order.redemption_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-flex items-center gap-1 text-sm text-primary underline"
                  >
                    Redeem on {card.name} <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
                <p className="font-semibold text-foreground">Order placed \u2014 code on the way</p>
                <p>
                  {venmoPayLink
                    ? providerLive === false
                      ? `Complete your ${formatUsd(order.amount_cents)} ${pendingPayLabel} payment to ${pendingRecipient}. Your order is saved as pending and will be emailed once confirmed.`
                      : `Complete your ${formatUsd(order.amount_cents)} ${pendingPayLabel} payment to ${pendingRecipient}. Once confirmed, your code is emailed and appears under “My Gift Cards”.`
                    : `Your ${card.name} order (${formatUsd(order.amount_cents)}) is recorded. Your code will appear under “My Gift Cards” and be sent to ${order.recipient_email}.`}
                </p>
                {venmoPayLink ? (
                  <Button
                    type="button"
                    className="w-full gap-2"
                    onClick={() => window.open(venmoPayLink, "_blank", "noopener,noreferrer")}
                  >
                    <Wallet className="h-4 w-4" />
                    Open {pendingPayLabel}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            )}

            <Button className="w-full" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : stage === "card" ? (
          <div className="space-y-3">
            <StripeCardForm
              amountLabel={formatUsd(priceCents)}
              submitLabel={`Pay ${formatUsd(priceCents)}`}
              summaryText={`${card.name} (${formatUsd(priceCents)}) · sent to ${email.trim()}`}
              onCancel={() => {
                setError(null);
                setStage("choose");
              }}
              onToken={handleCardToken}
            />
            {error ? <p className="text-center text-xs text-destructive">{error}</p> : null}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-semibold">Choose an amount</p>
              <div className="grid grid-cols-3 gap-2">
                {card.amounts.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setAmount(value)}
                    className={`rounded-xl border py-3 text-sm font-bold transition-colors ${
                      amount === value
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-card hover:border-primary/50"
                    }`}
                  >
                    ${value}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="gift-email" className="mb-1 block text-sm font-semibold">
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
                className="w-full rounded-lg border bg-card px-3 py-2 text-sm outline-none focus:border-primary"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                The code is emailed here. Send it to a friend to gift it.
              </p>
            </div>

            <div className="rounded-xl border bg-card p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Card value</span>
                <span className="font-semibold">{formatUsd(priceCents)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-muted-foreground">Fees</span>
                <span className="font-semibold">$0.00</span>
              </div>
              <div className="mt-2 flex items-center justify-between border-t pt-2">
                <span className="font-semibold">Total today</span>
                <span className="font-display text-lg">{formatUsd(priceCents)}</span>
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
                {busyMode === "venmo" ? "Placing order…" : "Pay with Venmo"}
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
              Gift cards are issued by the retailer and can&apos;t be returned once the code is
              revealed. Codes are masked in your order history until you open them.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
