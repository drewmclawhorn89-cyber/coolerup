import { useEffect, useMemo, useState } from "react";
import { CardElement, Elements, useElements, useStripe } from "@stripe/react-stripe-js";
import type { StripeCardElementChangeEvent } from "@stripe/stripe-js";
import { CreditCard, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  fetchStripePublicConfig,
  getStripeJs,
  type StripeRuntimeConfig,
} from "@/lib/stripeClient";

export type TokenizedCardResult = {
  token: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
};

type InnerProps = {
  amountLabel?: string | undefined;
  summaryText?: string | undefined;
  submitLabel?: string | undefined;
  dark?: boolean | undefined;
  onToken: (result: TokenizedCardResult) => Promise<void> | void;
  onCancel?: (() => void) | undefined;
};

function CardElementInner({
  amountLabel,
  summaryText,
  submitLabel,
  dark = false,
  onToken,
  onCancel,
}: InnerProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [holderName, setHolderName] = useState("");
  const [cardComplete, setCardComplete] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const elementOptions = useMemo(
    () => ({
      hidePostalCode: false,
      style: {
        base: {
          fontSize: "15px",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
          color: dark ? "#f8fafc" : "#0f172a",
          "::placeholder": {
            color: dark ? "#94a3b8" : "#64748b",
          },
          iconColor: dark ? "#f8fafc" : "#334155",
        },
        invalid: {
          color: "#ef4444",
          iconColor: "#ef4444",
        },
      },
    }),
    [dark],
  );

  const handleCardChange = (event: StripeCardElementChangeEvent) => {
    setCardComplete(event.complete);
    setCardError(event.error?.message ?? null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || submitting) return;
    const cardElement = elements.getElement(CardElement);
    if (!cardElement) {
      setCardError("Card input is still loading. Try again.");
      return;
    }

    setSubmitting(true);
    setCardError(null);
    try {
      const trimmedName = holderName.trim();
      const { error, paymentMethod } = await stripe.createPaymentMethod({
        type: "card",
        card: cardElement,
        ...(trimmedName ? { billing_details: { name: trimmedName } } : {}),
      });
      if (error || !paymentMethod) {
        setCardError(error?.message ?? "Could not verify that card.");
        return;
      }

      const card = paymentMethod.card;
      await onToken({
        token: paymentMethod.id,
        brand: String(card?.brand ?? "card").toLowerCase(),
        last4: String(card?.last4 ?? "0000"),
        expMonth: Number(card?.exp_month ?? 0) || 0,
        expYear: Number(card?.exp_year ?? 0) || 0,
      });
    } catch (err) {
      setCardError(err instanceof Error ? err.message : "Card payment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const label = submitLabel ?? (amountLabel ? `Pay ${amountLabel}` : "Pay");

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
      {summaryText ? (
        <div
          className={`rounded-lg border p-3 text-xs ${
            dark
              ? "border-white/15 bg-white/5 text-white/75"
              : "border-border bg-muted/40 text-muted-foreground"
          }`}
        >
          {summaryText}
        </div>
      ) : null}

      <div>
        <label
          htmlFor="stripe-card-holder"
          className={`mb-1 block text-xs font-semibold ${dark ? "text-white/80" : "text-foreground"}`}
        >
          Name on card
        </label>
        <input
          id="stripe-card-holder"
          type="text"
          autoComplete="cc-name"
          value={holderName}
          onChange={(e) => setHolderName(e.target.value)}
          placeholder="Alex Morgan"
          className={`w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-primary ${
            dark
              ? "border-white/15 bg-white/5 text-white placeholder:text-white/40"
              : "border-border bg-card text-foreground"
          }`}
        />
      </div>

      <div>
        <span
          className={`mb-1 block text-xs font-semibold ${dark ? "text-white/80" : "text-foreground"}`}
        >
          Card details
        </span>
        <div
          className={`rounded-lg border px-3 py-3 transition-colors focus-within:border-primary ${
            dark ? "border-white/15 bg-white/5" : "border-border bg-card"
          }`}
        >
          <CardElement options={elementOptions} onChange={handleCardChange} />
        </div>
      </div>

      {cardError ? (
        <p className="text-xs font-medium text-destructive" role="alert">
          {cardError}
        </p>
      ) : null}

      <div className="flex gap-2 pt-1">
        {onCancel ? (
          <Button
            type="button"
            variant={dark ? "ghost" : "outline"}
            className={`flex-1 ${dark ? "text-white/80 hover:bg-white/10 hover:text-white" : ""}`}
            disabled={submitting}
            onClick={onCancel}
          >
            Back
          </Button>
        ) : null}
        <Button
          type="submit"
          className="flex-1 gap-2 font-bold"
          disabled={!stripe || !cardComplete || submitting}
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CreditCard className="h-4 w-4" />
          )}
          {submitting ? "Processing…" : label}
        </Button>
      </div>

      <p
        className={`flex items-center justify-center gap-1.5 text-[11px] ${
          dark ? "text-white/50" : "text-muted-foreground"
        }`}
      >
        <Lock className="h-3 w-3 shrink-0" />
        Encrypted by Stripe — card details never touch Coolerup servers.
      </p>
    </form>
  );
}

export function StripeCardForm({
  amountLabel,
  summaryText,
  submitLabel,
  dark = false,
  onToken,
  onCancel,
}: InnerProps) {
  const [runtimeConfig, setRuntimeConfig] = useState<StripeRuntimeConfig | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchStripePublicConfig().then((cfg) => {
      if (alive) setRuntimeConfig(cfg);
    });
    return () => {
      alive = false;
    };
  }, []);

  const stripePromise = useMemo(
    () => getStripeJs(runtimeConfig?.publishableKey || undefined),
    [runtimeConfig?.publishableKey],
  );

  if (runtimeConfig && !runtimeConfig.configured) {
    return (
      <div className="space-y-3">
        <div
          className={`rounded-lg border p-3 text-xs ${
            dark
              ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
              : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
          }`}
        >
          Card payments aren&apos;t connected to Stripe on this server yet. Add{" "}
          <code className="font-mono">STRIPE_SECRET_KEY</code> in server environment settings, or
          pay with Venmo instead.
        </div>
        {onCancel ? (
          <Button
            type="button"
            variant={dark ? "ghost" : "outline"}
            className={`w-full ${dark ? "text-white/80 hover:bg-white/10 hover:text-white" : ""}`}
            onClick={onCancel}
          >
            Back
          </Button>
        ) : null}
      </div>
    );
  }

  if (runtimeConfig?.keyModeMismatch) {
    return (
      <div className="space-y-3">
        <div
          className={`rounded-lg border p-3 text-xs ${
            dark
              ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
              : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
          }`}
        >
          Stripe key mode mismatch: the server is running in{" "}
          <span className="font-semibold">{runtimeConfig.mode}</span> mode while the browser
          publishable key does not match. Update <code className="font-mono">STRIPE_PUBLISHABLE_KEY</code>{" "}
          or <code className="font-mono">STRIPE_SECRET_KEY</code> so both use the same mode.
        </div>
        {onCancel ? (
          <Button
            type="button"
            variant={dark ? "ghost" : "outline"}
            className={`w-full ${dark ? "text-white/80 hover:bg-white/10 hover:text-white" : ""}`}
            onClick={onCancel}
          >
            Back
          </Button>
        ) : null}
      </div>
    );
  }

  if (!stripePromise) {
    return (
      <div className="space-y-3">
        <div
          className={`rounded-lg border p-3 text-xs ${
            dark
              ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
              : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200"
          }`}
        >
          Card payments require a Stripe publishable key in this environment. Use Google Wallet or
          Venmo instead.
        </div>
        {onCancel ? (
          <Button
            type="button"
            variant={dark ? "ghost" : "outline"}
            className="w-full"
            onClick={onCancel}
          >
            Back
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <Elements key={runtimeConfig?.publishableKey ?? "default"} stripe={stripePromise}>
      <CardElementInner
        amountLabel={amountLabel}
        summaryText={summaryText}
        submitLabel={submitLabel}
        dark={dark}
        onToken={onToken}
        onCancel={onCancel}
      />
    </Elements>
  );
}
