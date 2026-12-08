import { useEffect, useState } from "react";
import { Lock, X } from "lucide-react";
import { toast } from "sonner";
import { ManualVenmoCheckout } from "@/components/ManualVenmoCheckout";
import { useAuth } from "@/hooks/useAuth";
import {
  FREE_PREVIEW_SECONDS,
  formatPriceCents,
  notifyPaidVideoChanged,
  rememberOwned,
  useVideoOwnership,
  type PaidVideoKind,
} from "@/lib/paidVideos";
import { withPaymentTimeout } from "@/lib/paymentTimeout";
import { paymentStatus } from "@/lib/payments.functions";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  WAITING_FOR_APPROVAL_MESSAGE,
  usePendingPurchaseStatus,
} from "@/lib/pendingPurchases";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";

const GOLD = "#FFC107";
const RED = "#FE2C55";

/**
 * The lock that sits on a paid video.
 *
 * Manual Venmo approval flow:
 *  1. User taps Buy ("Pay to Watch") -> sees Venmo instructions + exact amount + item + "I Paid"
 *  2. Tapping "I Paid" creates a pending_purchases row and shows "Waiting for approval"
 *  3. When approved, grants ownership in video_purchases and unlocks forever across devices
 *  4. When declined, shows "Payment not found"
 *
 * Black background, white text, zero Stripe, no button tap color change,
 * working X / Close button, 10-second timeout.
 */
export function PaidVideoGate({
  videoId,
  kind,
  priceCents,
  thumbnailUrl,
  title,
  onUnlocked,
  variant = "fill",
  className = "",
}: {
  videoId: string;
  kind: PaidVideoKind;
  priceCents: number;
  thumbnailUrl?: string | null | undefined;
  title?: string | undefined;
  onUnlocked?: (() => void) | undefined;
  variant?: "fill" | "compact" | undefined;
  className?: string | undefined;
}) {
  const auth = useAuth();
  const owned = useVideoOwnership(videoId, kind, true);
  const [sheetOpen, setSheetOpen] = useState(false);

  const canonicalItemId = `${kind}:${videoId}`;
  const { purchase: pendingPurchase } = usePendingPurchaseStatus({
    userId: auth.user?.id,
    itemType: "paid_video",
    itemId: canonicalItemId,
    enabled: Boolean(auth.user?.id && !owned),
    onApproved: () => {
      rememberOwned(kind, videoId);
      notifyPaidVideoChanged();
      toast.success("Unlocked — this video is yours forever.");
      onUnlocked?.();
    },
  });

  if (owned) return null;

  const buttonLabel =
    pendingPurchase?.status === "pending"
      ? WAITING_FOR_APPROVAL_MESSAGE
      : pendingPurchase?.status === "declined"
        ? PAYMENT_NOT_FOUND_MESSAGE
        : "Pay to Watch";

  return (
    <>
      <div
        className={`absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden bg-black/75 text-center ${className}`}
      >
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(circle at 50% 40%, rgba(0,0,0,0.35), rgba(0,0,0,0.85) 75%)",
          }}
        />

        <div
          className={`relative flex flex-col items-center gap-2 px-4 ${variant === "compact" ? "scale-90" : ""}`}
        >
          <span
            className="flex items-center justify-center rounded-full"
            style={{
              width: variant === "compact" ? 36 : 52,
              height: variant === "compact" ? 36 : 52,
              backgroundColor: "rgba(255,193,7,0.14)",
              border: `1px solid ${GOLD}`,
            }}
          >
            <Lock
              style={{ color: GOLD }}
              className={variant === "compact" ? "h-4 w-4" : "h-6 w-6"}
            />
          </span>

          <p className={`font-bold text-white ${variant === "compact" ? "text-xs" : "text-sm"}`}>
            {formatPriceCents(priceCents)}
          </p>

          {variant !== "compact" && (
            <p className="max-w-[16rem] text-xs text-white/70">
              {title ? title : `Watch the first ${FREE_PREVIEW_SECONDS} seconds free`}
            </p>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setSheetOpen(true);
            }}
            className={`mt-1 rounded-full font-bold text-white ${
              variant === "compact" ? "px-3 py-1 text-xs" : "px-5 py-2 text-sm"
            }`}
            style={{ backgroundColor: RED }}
          >
            {buttonLabel}
          </button>
        </div>
      </div>

      {sheetOpen && (
        <PurchaseSheet
          videoId={videoId}
          kind={kind}
          priceCents={priceCents}
          title={title}
          onClose={() => setSheetOpen(false)}
          onUnlocked={() => {
            setSheetOpen(false);
            onUnlocked?.();
          }}
        />
      )}
    </>
  );
}

function PurchaseSheet({
  videoId,
  kind,
  priceCents,
  title,
  onClose,
  onUnlocked,
}: {
  videoId: string;
  kind: PaidVideoKind;
  priceCents: number;
  title?: string | undefined;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const auth = useAuth();
  const [checking, setChecking] = useState(true);
  const [venmoAvailable, setVenmoAvailable] = useState(Boolean(DEFAULT_VENMO_RECIPIENT));
  const [venmoRecipient, setVenmoRecipient] = useState<string | null>(DEFAULT_VENMO_RECIPIENT);

  useEffect(() => {
    let alive = true;
    setChecking(true);
    withPaymentTimeout(
      paymentStatus().catch(() => ({
        configured: false,
        venmoConfigured: Boolean(DEFAULT_VENMO_RECIPIENT),
        venmoRecipient: DEFAULT_VENMO_RECIPIENT,
      })),
      4_000,
    )
      .then((status) => {
        if (!alive) return;
        setVenmoAvailable(status?.venmoConfigured !== false);
        setVenmoRecipient(status?.venmoRecipient ?? DEFAULT_VENMO_RECIPIENT);
      })
      .catch(() => {
        if (!alive) return;
        setVenmoAvailable(Boolean(DEFAULT_VENMO_RECIPIENT));
        setVenmoRecipient(DEFAULT_VENMO_RECIPIENT);
      })
      .finally(() => {
        if (alive) setChecking(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  const finish = () => {
    rememberOwned(kind, videoId);
    notifyPaidVideoChanged();
    toast.success("Unlocked — this video is yours forever.");
    onUnlocked();
  };

  const itemLabel = title ? `Paid Video: ${title}` : "Paid video";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Pay to watch"
        className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/20 bg-black p-5 text-white"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: GOLD }}>
              Paid video
            </p>
            <h2 className="mt-1 truncate text-lg font-bold text-white">
              {title || "Unlock this video"}
            </h2>
            <p className="mt-1 text-sm text-white/70">
              Pay once, watch forever across devices. The creator keeps 80%.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!auth.user && (
          <div className="mb-3 space-y-2 rounded-xl border border-white/20 bg-black p-3 text-sm text-white">
            <p>Sign in first so this unlocked video saves to your account.</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                void auth.signIn();
              }}
              className="h-10 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
            >
              Sign in
            </button>
          </div>
        )}

        {checking ? (
          <div className="py-4 text-center text-sm text-white/70">Loading payment details…</div>
        ) : (
          <ManualVenmoCheckout
            userId={auth.user?.id}
            itemType="paid_video"
            itemId={`${kind}:${videoId}`}
            itemLabel={itemLabel}
            amountCents={priceCents}
            venmoRecipient={venmoRecipient}
            venmoAvailable={venmoAvailable}
            note={`Coolerup paid video (${kind}) #${videoId.slice(0, 8)}`}
            metadata={{ videoId, kind, ...(title ? { title } : {}) }}
            onSignIn={() => {
              onClose();
              void auth.signIn();
            }}
            onClose={onClose}
            onApproved={finish}
          />
        )}
      </div>
    </div>
  );
}
