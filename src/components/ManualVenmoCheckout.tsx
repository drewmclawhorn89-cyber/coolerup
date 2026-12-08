import { useEffect, useRef, useState } from "react";
import { Check, Clock, ExternalLink, Loader2, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import {
  PAYMENT_FAILED_MESSAGE,
  PAYMENT_TIMEOUT_MS,
  PAYMENTS_UNAVAILABLE_MESSAGE,
  PaymentTimeoutError,
  withPaymentTimeout,
} from "@/lib/paymentTimeout";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PURCHASE_APPROVED_MESSAGE,
  WAITING_FOR_APPROVAL_MESSAGE,
  buildPendingPurchaseVenmoLinks,
  claimApprovedNotification,
  notifyPendingPurchasesChanged,
  usePendingPurchaseStatus,
  type PendingPurchaseItemType,
  type PendingPurchaseMetadata,
  type PendingPurchaseRow,
} from "@/lib/pendingPurchases";
import { createPendingPurchase } from "@/lib/pendingPurchases.functions";
import { DEFAULT_VENMO_RECIPIENT, amountString, venmoProfileUrl } from "@/lib/venmo";

type Props = {
  userId?: string | null | undefined;
  itemType: PendingPurchaseItemType;
  itemId: string;
  itemLabel: string;
  amountCents: number;
  venmoRecipient?: string | null | undefined;
  venmoAvailable?: boolean | undefined;
  note?: string | undefined;
  metadata?: PendingPurchaseMetadata | undefined;
  disabled?: boolean | undefined;
  disabledMessage?: string | null | undefined;
  onBeforeSubmit?: (() => boolean) | undefined;
  onSignIn?: (() => void) | undefined;
  onClose: () => void;
  onSubmitted?: ((row: PendingPurchaseRow) => void) | undefined;
  onApproved?: ((row: PendingPurchaseRow) => void) | undefined;
  repeatable?: boolean | undefined;
};

/**
 * Reusable Venmo manual-approval checkout panel used across ALL Coolerup paid flows:
 * Plus/Pro/VIP, Creator Membership, Paid Videos, Coins, and Gift Cards.
 *
 * Enforces:
 *  - Black background, white text
 *  - Buttons NEVER change color on tap
 *  - Working Close button at all times (even during Processing...)
 *  - Strict 10-second timeout on network requests
 *  - Live sync for "Waiting for approval" -> "approved" / "Payment not found"
 */
export function ManualVenmoCheckout({
  userId,
  itemType,
  itemId,
  itemLabel,
  amountCents,
  venmoRecipient = DEFAULT_VENMO_RECIPIENT,
  venmoAvailable = true,
  note,
  metadata,
  disabled = false,
  disabledMessage = null,
  onBeforeSubmit,
  onSignIn,
  onClose,
  onSubmitted,
  onApproved,
  repeatable,
}: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [retryFromDeclined, setRetryFromDeclined] = useState(false);
  const [freshCheckout, setFreshCheckout] = useState(false);

  const isRepeatable =
    repeatable ??
    (itemType === "coins" || itemType === "gift" || itemType === "subscription_gift");

  const inFlightRef = useRef(false);
  const attemptIdRef = useRef(0);
  const approvedHandledRef = useRef<string | null>(null);
  const sawPendingRef = useRef(false);

  const { purchase, setPurchase } = usePendingPurchaseStatus({
    userId,
    itemType,
    itemId,
    enabled: Boolean(userId && itemId),
    onApproved: (row) => {
      sawPendingRef.current = true;
      setFreshCheckout(false);
      if (approvedHandledRef.current !== row.id) {
        approvedHandledRef.current = row.id;
        if (claimApprovedNotification(row.id)) {
          toast.success(
            row.item_type === "subscription_gift" && row.metadata.generatedCode
              ? `${itemLabel} approved! Code: ${row.metadata.generatedCode}`
              : `${itemLabel} approved!`,
          );
        }
        onApproved?.(row);
        notifyPendingPurchasesChanged();
      }
    },
    onDeclined: () => {
      setRetryFromDeclined(false);
      setFreshCheckout(false);
      toast.error(PAYMENT_NOT_FOUND_MESSAGE);
    },
  });

  useEffect(() => {
    if (purchase?.status === "pending") {
      sawPendingRef.current = true;
    }
  }, [purchase?.status]);

  useEffect(() => {
    setRetryFromDeclined(false);
    setFreshCheckout(false);
    setFailedMessage(null);
    setNeedsSignIn(false);
    sawPendingRef.current = false;
  }, [itemType, itemId]);

  useEffect(() => {
    return () => {
      attemptIdRef.current += 1;
      inFlightRef.current = false;
    };
  }, []);

  const links = buildPendingPurchaseVenmoLinks({
    recipient: venmoRecipient ?? DEFAULT_VENMO_RECIPIENT,
    amountCents,
    note: note || `Coolerup ${itemLabel}`,
  });

  const amountUsd = amountString(amountCents);

  const handleClose = () => {
    attemptIdRef.current += 1;
    inFlightRef.current = false;
    setSubmitting(false);
    setFailedMessage(null);
    onClose();
  };

  const handleIPaid = async () => {
    if (inFlightRef.current) return;
    if (onBeforeSubmit && !onBeforeSubmit()) return;
    if (!userId) {
      onSignIn?.();
      return;
    }

    inFlightRef.current = true;
    const myAttempt = ++attemptIdRef.current;
    setFailedMessage(null);
    setNeedsSignIn(false);
    setSubmitting(true);

    try {
      const res = await withPaymentTimeout(
        createPendingPurchase({
          data: {
            itemType,
            itemId,
            ...(metadata ? { metadata } : {}),
          },
        }),
        PAYMENT_TIMEOUT_MS,
      );
      if (attemptIdRef.current !== myAttempt) return;
      if (!res.ok) {
        const msg = res.message || "";
        if (/unauthorized|authorization header|not_signed_in|jwt|session/i.test(msg)) {
          setNeedsSignIn(true);
          setFailedMessage("Sign in with Google or Email first to complete your purchase.");
        } else {
          setFailedMessage(msg || PAYMENT_FAILED_MESSAGE);
        }
        return;
      }
      setRetryFromDeclined(false);
      setNeedsSignIn(false);
      setPurchase(res.purchase);
      notifyPendingPurchasesChanged();
      toast.success(WAITING_FOR_APPROVAL_MESSAGE);
      onSubmitted?.(res.purchase);
    } catch (err) {
      if (attemptIdRef.current === myAttempt) {
        if (err instanceof PaymentTimeoutError) {
          setFailedMessage(PAYMENT_FAILED_MESSAGE);
        } else {
          const msg = err instanceof Error ? err.message : "";
          if (/unauthorized|authorization header|not_signed_in|jwt|session/i.test(msg)) {
            setNeedsSignIn(true);
            setFailedMessage("Sign in with Google or Email first to complete your purchase.");
          } else {
            setFailedMessage(PAYMENT_FAILED_MESSAGE);
          }
        }
      }
    } finally {
      if (attemptIdRef.current === myAttempt) {
        inFlightRef.current = false;
        setSubmitting(false);
      }
    }
  };

  if (!venmoAvailable || !venmoRecipient) {
    return (
      <div className="space-y-4 bg-black text-white">
        <div className="rounded-xl border border-white/20 bg-black p-4 text-center text-sm text-white">
          {PAYMENTS_UNAVAILABLE_MESSAGE}
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Close
        </button>
      </div>
    );
  }

  if (failedMessage) {
    return (
      <div className="space-y-3 bg-black text-white">
        <div className="rounded-xl border border-red-500/50 bg-black p-4 text-center text-sm font-semibold text-white">
          {failedMessage}
        </div>
        {needsSignIn && onSignIn ? (
          <button
            type="button"
            onClick={() => {
              setFailedMessage(null);
              setNeedsSignIn(false);
              onSignIn();
            }}
            className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
          >
            Sign in
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setFailedMessage(null);
              setNeedsSignIn(false);
            }}
            className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
          >
            Try again
          </button>
        )}
        <button
          type="button"
          onClick={handleClose}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Close
        </button>
      </div>
    );
  }

  if (purchase?.status === "pending") {
    return (
      <div className="space-y-4 bg-black text-white">
        <div className="rounded-2xl border border-white/20 bg-black p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-white/25 bg-black text-white">
            <Clock className="h-6 w-6" />
          </div>
          <p className="mt-3 text-base font-extrabold text-white">{WAITING_FOR_APPROVAL_MESSAGE}</p>
          <p className="mt-1 text-sm text-white/75">
            {itemLabel} · ${amountUsd}
          </p>
          <p className="mt-2 text-xs text-white/60">
            Your Venmo payment to @{links.recipient} is waiting for owner approval. Once approved,
            it unlocks on your account across every device.
          </p>
        </div>

        <button
          type="button"
          onClick={handleClose}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Close
        </button>
      </div>
    );
  }

  if (purchase?.status === "approved" && !freshCheckout && (!isRepeatable || sawPendingRef.current)) {
    return (
      <div className="space-y-4 bg-black text-white">
        <div className="rounded-2xl border border-emerald-500/40 bg-black p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-emerald-500/40 bg-black text-emerald-400">
            <Check className="h-6 w-6" />
          </div>
          <p className="mt-3 text-base font-extrabold text-white">{PURCHASE_APPROVED_MESSAGE}</p>
          <p className="mt-1 text-sm text-white/75">
            {itemLabel} · ${amountUsd}
          </p>
        </div>
        {isRepeatable && (
          <button
            type="button"
            onClick={() => setFreshCheckout(true)}
            className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
          >
            Buy another
          </button>
        )}
        <button
          type="button"
          onClick={handleClose}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Close
        </button>
      </div>
    );
  }

  if (purchase?.status === "declined" && !retryFromDeclined) {
    return (
      <div className="space-y-4 bg-black text-white">
        <div className="rounded-2xl border border-red-500/50 bg-black p-5 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-red-500/40 bg-black text-red-400">
            <X className="h-6 w-6" />
          </div>
          <p className="mt-3 text-base font-extrabold text-white">{PAYMENT_NOT_FOUND_MESSAGE}</p>
          <p className="mt-1 text-sm text-white/75">
            {itemLabel} · ${amountUsd}
          </p>
          <p className="mt-2 text-xs text-white/60">
            We didn&apos;t see ${amountUsd} in Venmo for @{links.recipient}. Send the payment on
            Venmo first, then tap Try again.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setRetryFromDeclined(true)}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={handleClose}
          className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
        >
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 bg-black text-white">
      <div className="rounded-xl border border-white/20 bg-black p-4">
        <p className="text-xs font-bold uppercase tracking-wider text-white/60">
          What you&apos;re buying
        </p>
        <p className="mt-1 text-base font-bold text-white">{itemLabel}</p>
        <div className="mt-3 flex items-baseline justify-between border-t border-white/15 pt-3">
          <span className="text-sm text-white/75">Exact amount</span>
          <span className="font-mono text-2xl font-extrabold text-white">${amountUsd}</span>
        </div>
      </div>

      <div className="rounded-xl border border-white/20 bg-black p-4 text-sm text-white">
        <p className="flex items-center gap-2 font-bold text-white">
          <Wallet className="h-4 w-4 text-white" /> Venmo payment instructions
        </p>
        <ol className="mt-2 space-y-1.5 text-xs text-white/80">
          <li>
            1. Open Venmo and send{" "}
            <span className="font-bold text-white">${amountUsd}</span> to{" "}
            <a
              href={venmoProfileUrl(links.recipient)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold text-white underline"
            >
              @{links.recipient}
            </a>
            .
          </li>
          <li>
            2. Include <span className="font-semibold text-white">{note || itemLabel}</span> in the
            note.
          </li>
          <li>
            3. Tap <span className="font-bold text-white">I Paid</span> below after sending.
          </li>
        </ol>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <a
            href={links.venmoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-black text-xs font-bold text-white"
          >
            Open Venmo <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href={links.appUrl}
            className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-black text-xs font-bold text-white"
          >
            Open Venmo App
          </a>
        </div>
      </div>

      {disabledMessage && (
        <p className="text-xs font-medium text-red-400">{disabledMessage}</p>
      )}

      {submitting && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-black px-3 py-2.5 text-sm text-white">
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
        disabled={submitting || disabled}
        onClick={() => void handleIPaid()}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white bg-black text-sm font-extrabold text-white disabled:opacity-50"
      >
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Processing...
          </>
        ) : (
          "I Paid"
        )}
      </button>

      <button
        type="button"
        onClick={handleClose}
        className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
      >
        Close
      </button>
    </div>
  );
}
