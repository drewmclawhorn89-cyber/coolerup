import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { COIN_PACKS } from "@/lib/coins";
import { submitCoinVenmoPayment, type CoinVenmoOrderResult } from "@/lib/coins.functions";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { normalizeVenmoHandle } from "@/lib/venmo";

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }> & { packId?: string };

function isMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Step-by-step Venmo checkout for coin packs (`coin_venmo_orders`).
 *
 * Venmo + Google Pay only (zero Stripe). Includes a strict 10-second timeout,
 * always-working X / Close button, and double-submit prevention.
 */
export function CoinVenmoSheet({
  order,
  open,
  onOpenChange,
  onSubmitted,
}: {
  order: ReadyOrder | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmitted: () => void;
  userId?: string | null | undefined;
  onSignIn?: (() => void) | undefined;
}) {
  const [payerHandle, setPayerHandle] = useState("");
  const [venmoNote, setVenmoNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setError(null);
    setSubmitting(false);
    setPayerHandle("");
    setVenmoNote("");
  }, [order?.orderId, open]);

  if (!order) return null;

  const pack =
    (order.packId ? COIN_PACKS.find((p) => p.id === order.packId) : undefined) ??
    COIN_PACKS.find((p) => p.cents === order.amountCents);

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setSubmitting(false);
    setError(null);
    onOpenChange(false);
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!order || inFlightRef.current) return;

    const normalized = normalizeVenmoHandle(payerHandle);
    if (!normalized) {
      setError("Enter the Venmo @username you paid from");
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setSubmitting(true);
    setError(null);

    try {
      const trimmedNote = venmoNote.trim();
      const res = await withPaymentTimeout(
        submitCoinVenmoPayment({
          data: {
            orderId: order.orderId,
            payerHandle: normalized,
            ...(trimmedNote ? { venmoNote: trimmedNote } : {}),
          },
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;

      if (!res.ok) {
        setError(res.message || PAYMENT_FAILED_MESSAGE);
        return;
      }

      toast.success("Payment submitted — checking your Venmo order now");
      onSubmitted();
      handleClose();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setError(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setSubmitting(false);
      }
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && handleClose()}>
      <DrawerContent
        className="max-h-[88dvh] border-t border-white/20 bg-black text-white focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Buy coins with Venmo</DrawerTitle>
        <DrawerDescription className="sr-only">
          Send ${order.amountUsd} to @{order.recipient} on Venmo with note {order.note}.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-2xl font-extrabold text-white">
                ${order.amountUsd}{" "}
                <span className="text-sm font-bold text-white/70">via Venmo</span>
              </p>
              <p className="mt-0.5 text-sm text-white/75">
                {pack ? `${pack.coins.toLocaleString()} coins` : "Coolerup coins"} · Order{" "}
                <code className="font-mono font-bold text-white">{order.referenceCode}</code>
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={handleClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3 rounded-2xl border border-white/20 bg-black p-4">
            <CopyRow label="Send to Venmo" value={`@${order.recipient}`} />
            <CopyRow label="Exact amount" value={`$${order.amountUsd}`} />
            <CopyRow label="Required note" value={order.note} />

            <a
              href={isMobile() ? order.appUrl : order.venmoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Open Venmo <ExternalLink className="h-4 w-4" />
            </a>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="venmo-payer-handle"
                className="mb-1 block text-xs font-semibold text-white"
              >
                Your Venmo @username
              </label>
              <input
                id="venmo-payer-handle"
                type="text"
                value={payerHandle}
                onChange={(e) => setPayerHandle(e.target.value)}
                placeholder="@your-venmo-handle"
                className="w-full rounded-xl border border-white/25 bg-black px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="venmo-payer-note"
                className="mb-1 block text-xs font-semibold text-white/75"
              >
                Note you included (optional)
              </label>
              <input
                id="venmo-payer-note"
                type="text"
                value={venmoNote}
                onChange={(e) => setVenmoNote(e.target.value)}
                placeholder={order.note}
                className="w-full rounded-xl border border-white/25 bg-black px-3 py-2.5 text-sm text-white placeholder:text-white/40 outline-none"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-xs text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#fe2c55] text-sm font-extrabold text-white disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                </>
              ) : (
                "I sent the Venmo payment"
              )}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </form>

          <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] text-white/60">
            <ShieldCheck className="h-3.5 w-3.5" /> Coins credit to your account as soon as the
            payment is confirmed.
          </p>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(`${label} copied`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy");
    }
  }

  return (
    <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2 last:border-b-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-white/60">{label}</p>
        <p className="truncate font-mono text-sm font-bold text-white">{value}</p>
      </div>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={`Copy ${label}`}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-black text-white"
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <Copy className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  );
}
