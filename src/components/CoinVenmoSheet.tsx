import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy, Loader2, ShieldCheck, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { submitCoinVenmoPayment, type CoinVenmoOrderResult } from "@/lib/coins.functions";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  navigateBackToFeed,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import { normalizeVenmoHandle, venmoProfileUrl } from "@/lib/venmo";

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }>;

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const el = document.createElement("textarea");
    el.value = value;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <div className="rounded-2xl border border-white/15 bg-zinc-950 p-3">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/60">{label}</p>
      <div className="mt-1 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-sm font-bold text-white">
          {value}
        </code>
        <button
          type="button"
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-white/25 bg-black px-3 py-1.5 text-xs font-bold text-white"
          onClick={() => {
            void copyText(value).then((ok) => {
              if (ok) {
                setCopied(true);
                toast.success(`${label} copied`);
              } else {
                toast.error("Couldn't copy — select it by hand");
              }
            });
          }}
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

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
}) {
  const [handle, setHandle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);

  useEffect(() => {
    if (!open) {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
      setHandle("");
      setNote("");
      setDone(false);
      setBusy(false);
      setFailedMessage(null);
    }
  }, [open]);

  if (!order) return null;

  const handleError = handle.trim() ? normalizeVenmoHandle(handle) === null : false;

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setBusy(false);
    setFailedMessage(null);
    onOpenChange(false);
  };

  const handleCloseToFeed = () => {
    handleClose();
    navigateBackToFeed();
  };

  async function submit() {
    if (!order || inFlightRef.current) return;
    const clean = normalizeVenmoHandle(handle);
    if (!clean) {
      toast.error("Enter the Venmo username you paid from");
      return;
    }

    const payload: { orderId: string; payerHandle: string; venmoNote?: string } = {
      orderId: order.orderId,
      payerHandle: clean,
    };
    const trimmed = note.trim();
    if (trimmed) payload.venmoNote = trimmed;

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setBusy(true);

    try {
      const result = await withPaymentTimeout(
        submitCoinVenmoPayment({ data: payload }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!result.ok) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
        return;
      }
      setDone(true);
      onSubmitted();
    } catch {
      if (attemptIdRef.current === myAttempt) {
        setFailedMessage(PAYMENT_FAILED_MESSAGE);
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <Drawer open={open} onOpenChange={(next) => !next && handleClose()}>
      <DrawerContent
        className="max-h-[88dvh] border-t border-white/15 bg-black text-white focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Pay with Venmo</DrawerTitle>
        <DrawerDescription className="sr-only">
          Send {order.amountUsd} to {order.recipient} on Venmo with your order code in the note.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-2xl font-extrabold text-white">
                {order.amountUsd}{" "}
                <span className="text-sm font-bold text-white/60">for coins</span>
              </p>
              <p className="mt-0.5 text-sm text-white/70">
                Send to{" "}
                <a
                  href={venmoProfileUrl(order.recipient)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-[#3d95ce] underline"
                >
                  @{order.recipient}
                </a>{" "}
                on Venmo
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={handleClose}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-black text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {failedMessage ? (
            <div className="mt-5 space-y-4">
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
          ) : done ? (
            <div className="mt-6 rounded-2xl border border-green-500/40 bg-zinc-950 p-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-500/20">
                <Check className="h-6 w-6 text-green-400" />
              </div>
              <p className="mt-3 font-extrabold text-white">We&apos;re checking your payment</p>
              <p className="mt-1 text-sm text-white/70">
                Order <code className="font-mono font-bold text-white">{order.referenceCode}</code>{" "}
                is in the queue. Your coins land as soon as the payment is matched — usually within
                a few hours.
              </p>
              <button
                type="button"
                className="mt-4 h-11 w-full rounded-xl bg-white text-sm font-bold text-black"
                onClick={handleClose}
              >
                Close
              </button>
            </div>
          ) : (
            <>
              <div className="mt-4 space-y-2">
                <CopyRow label="Send exactly" value={`$${order.amountUsd}`} />
                <CopyRow
                  label="Order code (put this in the Venmo note)"
                  value={order.referenceCode}
                />
                <CopyRow label="Venmo note" value={order.note} />
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <a
                  href={order.venmoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#3d95ce] text-sm font-bold text-white"
                >
                  Open Venmo <ArrowUpRight className="h-4 w-4" />
                </a>
                <a
                  href={order.appUrl}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
                >
                  <Smartphone className="h-4 w-4" /> Open app
                </a>
              </div>

              <ol className="mt-4 space-y-1.5 text-sm text-white/70">
                <li className="flex gap-2">
                  <span className="font-bold text-white">1.</span> Open Venmo and send{" "}
                  <span className="font-semibold text-white">${order.amountUsd}</span> to{" "}
                  <span className="font-semibold text-white">@{order.recipient}</span>.
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-white">2.</span> Put{" "}
                  <span className="font-mono font-semibold text-white">{order.referenceCode}</span>{" "}
                  in the note — without it we can&apos;t match your payment.
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-white">3.</span> Come back here and tell us the
                  username you paid from.
                </li>
              </ol>

              <div className="mt-5 rounded-2xl border border-white/15 bg-zinc-950 p-4">
                <p className="text-sm font-extrabold text-white">Already sent it?</p>
                <p className="mt-0.5 text-xs text-white/60">
                  We only need the account you paid from so we can find the payment.
                </p>

                <label
                  htmlFor="venmo-payer-handle"
                  className="mt-3 block text-xs font-bold uppercase tracking-wide text-white/60"
                >
                  Your Venmo username
                </label>
                <div className="mt-1 flex items-center rounded-lg border border-white/20 bg-black">
                  <span className="pl-3 text-sm font-bold text-white/60">@</span>
                  <input
                    id="venmo-payer-handle"
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="your-venmo"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="w-full bg-transparent px-2 py-2 text-sm text-white placeholder:text-white/40 outline-none"
                  />
                </div>
                {handleError && (
                  <p className="mt-1 text-xs text-red-400">
                    That doesn&apos;t look like a Venmo username.
                  </p>
                )}

                <label
                  htmlFor="venmo-note"
                  className="mt-3 block text-xs font-bold uppercase tracking-wide text-white/60"
                >
                  Transaction id or note (optional)
                </label>
                <input
                  id="venmo-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. 3928… or “sent from my phone”"
                  className="mt-1 w-full rounded-lg border border-white/20 bg-black px-3 py-2 text-sm text-white placeholder:text-white/40 outline-none"
                />

                {busy && (
                  <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-black px-3 py-2 text-sm text-white">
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

                <button
                  type="button"
                  className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-bold text-black disabled:opacity-50"
                  disabled={busy || !handle.trim() || handleError}
                  onClick={() => void submit()}
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  {busy ? "Processing..." : "I've sent the payment"}
                </button>
              </div>

              <p className="mt-4 flex items-start gap-2 text-xs text-white/60">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
                Coins are added by hand after the payment is matched, so it isn&apos;t instant. If
                nothing arrives within 24 hours, message an admin with your order code.
              </p>
            </>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
