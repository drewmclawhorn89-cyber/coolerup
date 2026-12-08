import { useEffect, useMemo, useState } from "react";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { CreditCard, Loader2, Lock } from "lucide-react";
import { STRIPE_PUBLISHABLE_KEY, stripeConfigured } from "@/lib/stripeConfig";
import { createStripeIntent, createStripeTrialSetup } from "@/lib/stripe.functions";
import type { StripeIntentRequest } from "@/lib/stripe.functions";
import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import {
  confirmStripePurchase,
  confirmStripeTrialSetup,
  type StripePurchaseResult,
} from "@/lib/stripePurchases.functions";

/**
 * Card checkout backed by Stripe Elements.
 *
 * The buyer types their card into Stripe's own iframe, so the card number never
 * touches Coolerup's code or servers. The browser only ever receives a
 * publishable key and a PaymentIntent client secret; the amount is decided by
 * the server, and the purchase is only granted after the server asks Stripe
 * whether the charge really succeeded.
 */

let stripePromise: Promise<Stripe | null> | null = null;

export function stripeJs(): Promise<Stripe | null> | null {
  if (!stripeConfigured()) return null;
  if (!stripePromise) stripePromise = loadStripe(STRIPE_PUBLISHABLE_KEY);
  return stripePromise;
}

type CardFormProps = {
  clientSecret: string;
  amountLabel: string;
  submitLabel: string;
  busy: boolean;
  onConfirm: (paymentIntentId: string) => void;
  onError: (message: string) => void;
};

function CardForm({
  clientSecret,
  amountLabel,
  submitLabel,
  busy,
  onConfirm,
  onError,
}: CardFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [ready, setReady] = useState(false);

  async function submit() {
    if (!stripe || !elements || submitting || busy) return;
    setSubmitting(true);
    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        redirect: "if_required",
      });
      if (error) {
        onError(error.message ?? "That card was declined. Try another card.");
        return;
      }
      if (!paymentIntent) {
        onError("Payment did not go through");
        return;
      }
      if (paymentIntent.status === "processing") {
        onError("Your payment is still processing. Check back in a moment.");
        return;
      }
      if (paymentIntent.status !== "succeeded") {
        onError("That card was declined. Try another card.");
        return;
      }
      onConfirm(paymentIntent.id);
    } catch {
      onError("Payment did not go through");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-white/20 bg-white p-3">
        <PaymentElement onReady={() => setReady(true)} />
      </div>
      <button
        type="button"
        disabled={!ready || submitting || busy || !stripe}
        onClick={() => void submit()}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#635bff] text-sm font-extrabold text-white disabled:opacity-60"
      >
        {submitting || busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Processing...
          </>
        ) : (
          <>
            <Lock className="h-4 w-4" /> {submitLabel} · {amountLabel}
          </>
        )}
      </button>
      <p className="text-center text-[11px] text-white/60">
        Card details go straight to Stripe. Coolerup never sees your card number.
      </p>
    </div>
  );
}

type StripePayButtonProps = {
  /** What is being bought. The server decides the price. */
  request: StripeIntentRequest;
  amountLabel: string;
  label?: string;
  disabled?: boolean;
  onPaid: (result: StripePurchaseResult) => void;
  onError?: (message: string) => void;
  className?: string;
};

/**
 * One-tap "Pay with card" button: creates the intent, shows Stripe's card
 * fields, then confirms the purchase on the server.
 */
export function StripePayButton({
  request,
  amountLabel,
  label = "Pay with card",
  disabled,
  onPaid,
  onError,
  className,
}: StripePayButtonProps) {
  const [phase, setPhase] = useState<"idle" | "loading" | "card" | "confirming">("idle");
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const configured = stripeConfigured();
  const stripe = useMemo(() => stripeJs(), []);

  useEffect(() => {
    if (phase !== "idle") return;
    setError(null);
  }, [phase]);

  const reportError = (message: string) => {
    setError(message);
    onError?.(message);
  };

  async function start() {
    if (!configured) {
      reportError("Card payments aren't set up yet");
      return;
    }
    setPhase("loading");
    setError(null);
    try {
      const out = await createStripeIntent({ data: request });
      if (!out.ok) {
        reportError(out.message);
        setPhase("idle");
        return;
      }
      setClientSecret(out.clientSecret);
      setPaymentIntentId(out.paymentIntentId);
      setPhase("card");
    } catch {
      reportError("We couldn't reach Stripe. Try again.");
      setPhase("idle");
    }
  }

  async function confirm(id: string) {
    setPhase("confirming");
    try {
      const out = await confirmStripePurchase({ data: { paymentIntentId: id } });
      if (!out.ok) {
        reportError(out.message);
        setPhase("card");
        return;
      }
      onPaid(out);
      setPhase("idle");
      setClientSecret(null);
      setPaymentIntentId(null);
    } catch {
      reportError("Payment did not go through");
      setPhase("card");
    }
  }

  if (!configured) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          disabled
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-black text-sm font-bold text-white/50"
        >
          <CreditCard className="h-4 w-4" /> Card payments aren&apos;t set up yet
        </button>
        <ManualVenmoButton request={request} disabled={disabled} />
      </div>
    );
  }

  if (phase === "card" || phase === "confirming") {
    if (!clientSecret || !stripe) {
      reportError("We couldn't start the card form. Try again.");
      setPhase("idle");
      return null;
    }
    return (
      <Elements stripe={stripe} options={{ clientSecret, appearance: { theme: "stripe" } }}>
        <CardForm
          clientSecret={clientSecret}
          amountLabel={amountLabel}
          submitLabel={label}
          busy={phase === "confirming"}
          onConfirm={(id) => void confirm(id || paymentIntentId || "")}
          onError={reportError}
        />
        <button
          type="button"
          onClick={() => {
            setPhase("idle");
            setClientSecret(null);
            setPaymentIntentId(null);
            setError(null);
          }}
          className="mt-2 h-10 w-full rounded-xl border border-white/25 bg-black text-xs font-semibold text-white/75"
        >
          Cancel
        </button>
      </Elements>
    );
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={disabled || phase === "loading"}
        onClick={() => void start()}
        className={
          className ??
          "flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#635bff] text-sm font-extrabold text-white disabled:opacity-60"
        }
      >
        {phase === "loading" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Loading card form...
          </>
        ) : (
          <>
            <CreditCard className="h-4 w-4" /> {label}
          </>
        )}
      </button>
      <ManualVenmoButton request={request} disabled={disabled || phase !== "idle"} />
      {error && (
        <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs font-medium text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Card-on-file for a free trial. Uses a SetupIntent so no money moves, but the
 * card is still verified by Stripe before the trial starts.
 */
export function StripeTrialButton({
  planId,
  label = "Start free trial",
  onStarted,
  onError,
}: {
  planId: string;
  label?: string;
  onStarted: (result: { planId: string; endsAt: string }) => void;
  onError?: (message: string) => void;
}) {
  const [phase, setPhase] = useState<"idle" | "loading" | "card" | "confirming">("idle");
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const configured = stripeConfigured();
  const stripe = useMemo(() => stripeJs(), []);

  const reportError = (message: string) => {
    setError(message);
    onError?.(message);
  };

  async function start() {
    setPhase("loading");
    setError(null);
    try {
      const out = await createStripeTrialSetup({ data: { planId } });
      if (!out.ok) {
        reportError(out.message);
        setPhase("idle");
        return;
      }
      setClientSecret(out.clientSecret);
      setPhase("card");
    } catch {
      reportError("We couldn't reach Stripe. Try again.");
      setPhase("idle");
    }
  }

  async function confirm(id: string) {
    setPhase("confirming");
    try {
      const out = await confirmStripeTrialSetup({ data: { setupIntentId: id, planId } });
      if (!out.ok) {
        reportError(out.message);
        setPhase("card");
        return;
      }
      onStarted({ planId: out.planId, endsAt: out.endsAt });
      setPhase("idle");
      setClientSecret(null);
    } catch {
      reportError("Payment did not go through");
      setPhase("card");
    }
  }

  if (!configured) {
    return (
      <button
        type="button"
        disabled
        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/25 bg-black text-sm font-bold text-white/50"
      >
        <CreditCard className="h-4 w-4" /> Card payments aren&apos;t set up yet
      </button>
    );
  }

  if ((phase === "card" || phase === "confirming") && clientSecret && stripe) {
    return (
      <Elements stripe={stripe} options={{ clientSecret, appearance: { theme: "stripe" } }}>
        <CardForm
          clientSecret={clientSecret}
          amountLabel="no charge today"
          submitLabel={label}
          busy={phase === "confirming"}
          onConfirm={(id) => void confirm(id)}
          onError={reportError}
        />
        <button
          type="button"
          onClick={() => {
            setPhase("idle");
            setClientSecret(null);
            setError(null);
          }}
          className="mt-2 h-10 w-full rounded-xl border border-white/25 bg-black text-xs font-semibold text-white/75"
        >
          Cancel
        </button>
      </Elements>
    );
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={phase === "loading"}
        onClick={() => void start()}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#635bff] text-sm font-extrabold text-white disabled:opacity-60"
      >
        {phase === "loading" ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Loading card form...
          </>
        ) : (
          <>
            <CreditCard className="h-4 w-4" /> {label}
          </>
        )}
      </button>
      {error && (
        <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs font-medium text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
