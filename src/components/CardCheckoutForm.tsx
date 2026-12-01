import { useEffect, useRef, useState } from "react";
import { CreditCard, ExternalLink, Loader2, Lock } from "lucide-react";
import {
  envStripePublishableKey,
  getStripeClient,
  isRunningInIframe,
  type StripeCardElement,
  type StripeInstance,
} from "@/lib/stripeClient";

export type PreparedCardIntent =
  | {
      ok: true;
      clientSecret: string;
      publishableKey?: string | null;
      meta?: Record<string, unknown>;
    }
  | { ok: false; configured?: boolean; message: string };

export type ConfirmedCardPayment = { ok: true; message?: string } | { ok: false; message: string };

type Props = {
  title: string;
  amountCents: number;
  theme?: "light" | "dark" | undefined;
  publishableKeyHint?: string | null | undefined;
  submitLabel?: string | undefined;
  onCreateIntent: () => Promise<PreparedCardIntent>;
  onConfirmPayment: (
    paymentIntentId: string,
    meta?: Record<string, unknown>,
  ) => Promise<ConfirmedCardPayment>;
  onHostedCheckout?:
    (() => Promise<{ ok: true; url: string } | { ok: false; message: string }>) | undefined;
  onSuccess: () => void;
  onCancel?: (() => void) | undefined;
};

function formatUsdCents(cents: number): string {
  return `$${(Math.max(0, Math.round(cents)) / 100).toFixed(2)}`;
}

/**
 * PCI-safe credit / debit card checkout backed by Stripe.js Card Element.
 *
 * Raw card digits are entered inside Stripe's hosted iframe and confirmed
 * directly against a server-created PaymentIntent `client_secret` whose price
 * comes from the database.
 */
export function CardCheckoutForm({
  title,
  amountCents,
  theme = "light",
  publishableKeyHint,
  submitLabel,
  onCreateIntent,
  onConfirmPayment,
  onHostedCheckout,
  onSuccess,
  onCancel,
}: Props) {
  const dark = theme === "dark";
  const mountRef = useRef<HTMLDivElement>(null);
  const stripeRef = useRef<StripeInstance | null>(null);
  const cardRef = useRef<StripeCardElement | null>(null);

  const [holder, setHolder] = useState("");
  const [elementReady, setElementReady] = useState(false);
  const [cardComplete, setCardComplete] = useState(false);
  const [loadingElement, setLoadingElement] = useState(true);
  const [elementUnavailable, setElementUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedKey = (publishableKeyHint || envStripePublishableKey() || "").trim();

  useEffect(() => {
    let alive = true;
    let mountedCard: StripeCardElement | null = null;

    if (!resolvedKey.startsWith("pk_")) {
      setLoadingElement(false);
      setElementUnavailable(true);
      return;
    }

    setLoadingElement(true);
    setElementUnavailable(false);

    void getStripeClient(resolvedKey).then((stripe) => {
      if (!alive) return;
      if (!stripe || !mountRef.current) {
        setLoadingElement(false);
        setElementUnavailable(true);
        return;
      }

      stripeRef.current = stripe;
      const elements = stripe.elements();
      const card = elements.create("card", {
        hidePostalCode: false,
        style: {
          base: {
            color: dark ? "#ffffff" : "#111827",
            fontSize: "15px",
            fontFamily: "system-ui, -apple-system, sans-serif",
            "::placeholder": {
              color: dark ? "rgba(255,255,255,0.45)" : "#9ca3af",
            },
          },
          invalid: {
            color: "#ef4444",
          },
        },
      });

      card.on("ready", () => {
        if (alive) {
          setElementReady(true);
          setLoadingElement(false);
        }
      });

      card.on("change", (ev) => {
        if (!alive) return;
        setCardComplete(Boolean(ev.complete));
        if (ev.error?.message) setError(ev.error.message);
        else setError(null);
      });

      card.mount(mountRef.current);
      cardRef.current = card;
      mountedCard = card;
    });

    return () => {
      alive = false;
      try {
        mountedCard?.destroy();
      } catch {
        // Ignore teardown errors when dialog unmounts quickly.
      }
      cardRef.current = null;
      stripeRef.current = null;
      setElementReady(false);
    };
  }, [resolvedKey, dark]);

  const handlePayWithCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || checkoutBusy) return;
    setError(null);

    if (!holder.trim()) {
      setError("Enter the name on your card");
      return;
    }

    setBusy(true);
    try {
      const prepared = await onCreateIntent();
      if (!prepared.ok) {
        setError(prepared.message);
        return;
      }

      let stripe = stripeRef.current;
      const card = cardRef.current;
      if (!stripe && prepared.publishableKey) {
        stripe = await getStripeClient(prepared.publishableKey);
      }

      if (!stripe || !card) {
        setError("Card input couldn't finish loading — use Stripe Checkout below if available.");
        return;
      }

      const confirmed = await stripe.confirmCardPayment(prepared.clientSecret, {
        payment_method: {
          card,
          billing_details: { name: holder.trim() },
        },
      });

      if (confirmed.error) {
        setError(confirmed.error.message || "Your card was declined.");
        return;
      }

      const intentId = confirmed.paymentIntent?.id;
      if (!intentId || confirmed.paymentIntent?.status !== "succeeded") {
        setError("Card payment didn't complete. Try again.");
        return;
      }

      const settled = await onConfirmPayment(intentId, prepared.meta);
      if (!settled.ok) {
        setError(settled.message);
        return;
      }

      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Card payment failed");
    } finally {
      setBusy(false);
    }
  };

  const handleHostedCheckout = async () => {
    if (!onHostedCheckout || busy || checkoutBusy) return;
    setError(null);
    setCheckoutBusy(true);
    try {
      const res = await onHostedCheckout();
      if (!res.ok) {
        setError(res.message);
        return;
      }
      window.location.assign(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open Stripe Checkout");
    } finally {
      setCheckoutBusy(false);
    }
  };

  const inIframe = isRunningInIframe();
  const labelText = submitLabel ?? `Pay ${formatUsdCents(amountCents)}`;

  return (
    <form onSubmit={(e) => void handlePayWithCard(e)} className="space-y-3">
      <div
        className={`rounded-xl border p-3 text-xs ${
          dark
            ? "border-white/15 bg-white/[0.05] text-white/75"
            : "border-gray-200 bg-gray-50 text-gray-600"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">{title}</span>
          <span className={`font-bold tabular-nums ${dark ? "text-white" : "text-black"}`}>
            {formatUsdCents(amountCents)}
          </span>
        </div>
      </div>

      {!elementUnavailable && (
        <>
          <div>
            <label
              htmlFor="stripe-card-holder"
              className={`mb-1 block text-xs font-medium ${dark ? "text-white/80" : "text-gray-700"}`}
            >
              Name on card
            </label>
            <input
              id="stripe-card-holder"
              type="text"
              autoComplete="cc-name"
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
              placeholder="Alex Morgan"
              disabled={busy || checkoutBusy}
              className={`w-full rounded-lg border px-3 py-2 text-sm outline-none ${
                dark
                  ? "border-white/20 bg-white/[0.06] text-white placeholder:text-white/40 focus:border-[#fe2c55]"
                  : "border-gray-300 bg-white text-black placeholder:text-gray-400 focus:border-blue-600"
              }`}
            />
          </div>

          <div>
            <label
              className={`mb-1 block text-xs font-medium ${dark ? "text-white/80" : "text-gray-700"}`}
            >
              Debit or credit card
            </label>
            <div
              className={`relative min-h-[42px] rounded-lg border px-3 py-2.5 ${
                dark ? "border-white/20 bg-white/[0.06]" : "border-gray-300 bg-white"
              }`}
            >
              {loadingElement && !elementReady && (
                <div
                  className={`flex items-center gap-2 text-xs ${dark ? "text-white/60" : "text-gray-500"}`}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading secure card input…
                </div>
              )}
              <div ref={mountRef} />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || checkoutBusy || loadingElement || !cardComplete}
            className={`flex w-full items-center justify-center gap-2 rounded-full px-4 py-3 text-sm font-bold text-white transition disabled:opacity-50 ${
              dark ? "bg-[#fe2c55] hover:bg-[#fe2c55]/90" : "bg-blue-600 hover:bg-blue-700"
            }`}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CreditCard className="h-4 w-4" />
            )}
            {busy ? "Processing…" : labelText}
          </button>
        </>
      )}

      {elementUnavailable && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            dark
              ? "border-amber-400/30 bg-amber-500/10 text-amber-200"
              : "border-amber-300 bg-amber-50 text-amber-900"
          }`}
        >
          {onHostedCheckout
            ? "Inline card entry needs Stripe publishable key configured. You can use Stripe Checkout below when Stripe secret key is set."
            : "Live card payments aren't connected yet. An admin needs to add STRIPE_SECRET_KEY and VITE_STRIPE_PUBLISHABLE_KEY."}
        </div>
      )}

      {onHostedCheckout && (!inIframe || elementUnavailable) && (
        <button
          type="button"
          disabled={busy || checkoutBusy}
          onClick={() => void handleHostedCheckout()}
          className={`flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${
            dark
              ? "border-white/20 text-white hover:bg-white/10"
              : "border-gray-300 text-gray-800 hover:bg-gray-100"
          }`}
        >
          {checkoutBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ExternalLink className="h-4 w-4" />
          )}
          {checkoutBusy
            ? "Opening checkout…"
            : `Pay ${formatUsdCents(amountCents)} on Stripe Checkout`}
        </button>
      )}

      {error && (
        <p role="alert" className="text-center text-xs font-medium text-red-500">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-1">
        {onCancel ? (
          <button
            type="button"
            disabled={busy || checkoutBusy}
            onClick={onCancel}
            className={`text-xs font-medium underline-offset-2 hover:underline ${
              dark ? "text-white/60" : "text-gray-500"
            }`}
          >
            Back
          </button>
        ) : (
          <span />
        )}
        <span
          className={`flex items-center gap-1 text-[11px] ${dark ? "text-white/50" : "text-gray-400"}`}
        >
          <Lock className="h-3 w-3" /> Encrypted by Stripe
        </span>
      </div>
    </form>
  );
}
