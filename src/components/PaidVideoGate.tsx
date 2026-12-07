import { useEffect, useState } from "react";
import { Banknote, Coins, CreditCard, DollarSign, Loader2, Lock, Smartphone, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { StripeCardForm, type TokenizedCardResult } from "@/components/StripeCardForm";
import { useAuth } from "@/hooks/useAuth";
import { useCoins } from "@/lib/coins";
import { chargeVideoWithGooglePay } from "@/lib/payments.functions";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";
import {
  FREE_PREVIEW_SECONDS,
  coinsForPriceCents,
  formatPriceCents,
  purchasePaidVideoWithCoins,
  rememberOwned,
  notifyPaidVideoChanged,
  useVideoOwnership,
  type PaidVideoKind,
} from "@/lib/paidVideos";

const GOLD = "#FFC107";
const RED = "#FE2C55";

/**
 * The lock that sits on a paid video.
 *
 * Renders nothing once the viewer owns the video, so callers can drop it on top
 * of any player unconditionally. Tapping "Pay to Watch" opens the purchase
 * sheet supporting Coolerup Coins, Card, and Google Wallet; once unlocked,
 * access is permanent and the database refuses to charge twice.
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

  // Confirm Cash App / PayPal redirect returns for this specific paid video.
  useEffect(() => {
    if (typeof window === "undefined" || !auth.user || owned) return;
    const params = new URLSearchParams(window.location.search);
    if (
      params.get("coolerup_pay") !== "video" ||
      params.get("video_id") !== videoId ||
      params.get("video_kind") !== kind
    ) {
      return;
    }
    const paymentIntentId = params.get("payment_intent");
    const redirectStatus = params.get("redirect_status");
    if (!paymentIntentId) return;

    const cleanUrl = () => {
      for (const k of [
        "coolerup_pay",
        "coolerup_pay_method",
        "video_id",
        "video_kind",
        "payment_intent",
        "payment_intent_client_secret",
        "redirect_status",
      ]) {
        params.delete(k);
      }
      const next = params.toString();
      window.history.replaceState(
        {},
        "",
        next ? `${window.location.pathname}?${next}` : window.location.pathname,
      );
    };

    if (redirectStatus === "failed" || redirectStatus === "canceled") {
      cleanUrl();
      toast.info("Video payment was canceled or did not complete.");
      return;
    }

    let alive = true;
    chargeVideoWithGooglePay({ data: { videoId, kind, paymentIntentId } })
      .then((res) => {
        if (!alive) return;
        cleanUrl();
        if (!res.ok) {
          toast.error(res.message);
          return;
        }
        rememberOwned(kind, videoId);
        notifyPaidVideoChanged();
        toast.success("Unlocked — this video is yours forever.");
        onUnlocked?.();
      })
      .catch((err) => {
        if (!alive) return;
        toast.error(err instanceof Error ? err.message : "Could not confirm your video payment.");
      });
    return () => {
      alive = false;
    };
  }, [auth.user, owned, videoId, kind, onUnlocked]);

  if (owned) return null;

  return (
    <>
      <div
        className={`absolute inset-0 z-20 flex flex-col items-center justify-center overflow-hidden text-center ${className}`}
        style={{ backgroundColor: "rgba(0,0,0,0.72)" }}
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

          <p
            className={`font-bold ${variant === "compact" ? "text-xs" : "text-sm"}`}
            style={{ color: "#fff" }}
          >
            {formatPriceCents(priceCents)}
          </p>

          {variant !== "compact" && (
            <p className="max-w-[16rem] text-xs" style={{ color: "rgba(255,255,255,0.7)" }}>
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
            className={`mt-1 rounded-full font-bold text-white transition active:scale-95 ${
              variant === "compact" ? "px-3 py-1 text-xs" : "px-5 py-2 text-sm"
            }`}
            style={{ backgroundColor: RED }}
          >
            Pay to Watch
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
  const wallet = useCoins(auth.user?.id);
  const [stage, setStage] = useState<"choose" | "card">("choose");
  const [busy, setBusy] = useState<"coins" | "gpay" | "applepay" | "cashapp" | "paypal" | null>(
    null,
  );
  const [preparedWallet, setPreparedWallet] = useState<PreparedWalletRequest | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void prepareStripeWalletRequest(priceCents, title || "Paid video").then((prepared) => {
      if (alive) setPreparedWallet(prepared);
    });
    return () => {
      alive = false;
    };
  }, [priceCents, title]);

  const coinCost = coinsForPriceCents(priceCents);
  const balance = wallet.balance ?? 0;
  const canAfford = wallet.balance != null && balance >= coinCost;

  const finish = () => {
    rememberOwned(kind, videoId);
    notifyPaidVideoChanged();
    toast.success("Unlocked — this video is yours forever.");
    onUnlocked();
  };

  const payWithCoins = async () => {
    if (!auth.user) {
      setError("Sign in to buy this video.");
      return;
    }
    setBusy("coins");
    setError(null);
    const result = await purchasePaidVideoWithCoins(videoId, kind);
    setBusy(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    void wallet.refresh();
    finish();
  };

  const executeVideoCharge = (args: { paymentToken?: string; paymentIntentId?: string }) =>
    chargeVideoWithGooglePay({
      data: { videoId, kind, ...args },
    });

  const handleCardToken = async (cardResult: TokenizedCardResult) => {
    if (!auth.user) {
      throw new Error("Sign in to buy this video.");
    }
    setError(null);
    const res = await runWithThreeDSecure(executeVideoCharge, cardResult.token);
    if (!res.ok) {
      throw new Error(res.message);
    }
    finish();
  };

  const payWithGoogleWallet = async () => {
    if (!auth.user) {
      setError("Sign in to buy this video.");
      return;
    }
    setBusy("gpay");
    setError(null);
    try {
      const out = await payWithGoogleWalletFlow({
        amountUsd: priceCents / 100,
        label: title || "Paid video",
        preparedWallet,
        execute: executeVideoCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finish();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google Wallet payment failed.");
    } finally {
      setBusy(null);
    }
  };

  const payWithApplePay = async () => {
    if (!auth.user) {
      setError("Sign in to buy this video.");
      return;
    }
    setBusy("applepay");
    setError(null);
    try {
      const out = await payWithApplePayFlow({
        preparedWallet,
        execute: executeVideoCharge,
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finish();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Apple Pay failed.");
    } finally {
      setBusy(null);
    }
  };

  const payWithAltMethod = async (method: "cashapp" | "paypal") => {
    if (!auth.user) {
      setError("Sign in to buy this video.");
      return;
    }
    setBusy(method);
    setError(null);
    try {
      const out = await payWithAltMethodFlow({
        method,
        item: { kind: "video", videoId, videoKind: kind },
        amountCents: priceCents,
        returnParams: {
          coolerup_pay: "video",
          video_id: videoId,
          video_kind: kind,
        },
        confirmIntent: (paymentIntentId) => executeVideoCharge({ paymentIntentId }),
      });
      if (out.kind === "cancelled" || out.kind === "redirecting") return;
      if (out.kind === "direct_fallback") {
        window.open(out.url, "_blank", "noopener,noreferrer");
        toast.info(
          `Finish sending via ${method === "cashapp" ? "Cash App" : "PayPal"} — instant video unlock requires Stripe checkout.`,
        );
        return;
      }
      if (out.kind === "error") {
        setError(out.message);
        return;
      }
      if (out.result.ok) {
        finish();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `${method === "cashapp" ? "Cash App" : "PayPal"} payment failed.`,
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center p-3 sm:items-center"
      style={{ backgroundColor: "rgba(0,0,0,0.75)" }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Pay to watch"
        className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border p-5"
        style={{ backgroundColor: "#000", borderColor: "rgba(255,255,255,0.16)", color: "#fff" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: GOLD }}>
              Paid video
            </p>
            <h2 className="mt-1 truncate text-lg font-bold" style={{ color: "#fff" }}>
              {title || "Unlock this video"}
            </h2>
            <p className="mt-1 text-sm" style={{ color: "rgba(255,255,255,0.65)" }}>
              Pay once, watch forever. The creator keeps 80%.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5" style={{ color: "rgba(255,255,255,0.7)" }} />
          </button>
        </div>

        <div
          className="mt-4 flex items-center justify-between rounded-xl border px-4 py-3"
          style={{ borderColor: "rgba(255,193,7,0.4)", backgroundColor: "rgba(255,193,7,0.08)" }}
        >
          <span className="text-sm" style={{ color: "rgba(255,255,255,0.8)" }}>
            Price
          </span>
          <span className="text-xl font-bold" style={{ color: GOLD }}>
            {formatPriceCents(priceCents)}
          </span>
        </div>

        {stage === "card" ? (
          <div className="mt-4">
            <StripeCardForm
              dark
              amountLabel={formatPriceCents(priceCents)}
              submitLabel={`Pay ${formatPriceCents(priceCents)}`}
              onCancel={() => {
                setError(null);
                setStage("choose");
              }}
              onToken={handleCardToken}
            />
          </div>
        ) : (
          <>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={busy != null || !canAfford}
                onClick={() => void payWithCoins()}
                className="flex w-full items-center justify-between rounded-full px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
                style={{ backgroundColor: RED }}
              >
                <span className="flex items-center gap-2">
                  <Coins className="h-4 w-4" />
                  Pay with Coins
                </span>
                <span className="tabular-nums">
                  {busy === "coins" ? "…" : `${coinCost.toLocaleString()} coins`}
                </span>
              </button>

              <button
                type="button"
                disabled={busy != null}
                onClick={() => {
                  if (!auth.user) {
                    setError("Sign in to buy this video.");
                    return;
                  }
                  setError(null);
                  setStage("card");
                }}
                className="flex w-full items-center justify-between rounded-full border border-white/20 bg-white/10 px-4 py-3 text-sm font-bold text-white hover:bg-white/15 disabled:opacity-50"
              >
                <span className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4" />
                  Pay with Card
                </span>
                <span className="tabular-nums">{formatPriceCents(priceCents)}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void payWithApplePay()}
                  className="flex items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2.5 text-xs font-bold text-black hover:bg-zinc-200 disabled:opacity-50"
                >
                  {busy === "applepay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Smartphone className="h-4 w-4" />
                  )}
                  Apple Pay
                </button>

                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void payWithGoogleWallet()}
                  className="flex items-center justify-center gap-1.5 rounded-full bg-zinc-100 px-3 py-2.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50"
                >
                  {busy === "gpay" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Wallet className="h-4 w-4" />
                  )}
                  Google Wallet
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void payWithAltMethod("cashapp")}
                  className="flex items-center justify-center gap-1.5 rounded-full bg-[#00D632] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#00be2c] disabled:opacity-50"
                >
                  {busy === "cashapp" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <DollarSign className="h-4 w-4" />
                  )}
                  Cash App
                </button>

                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void payWithAltMethod("paypal")}
                  className="flex items-center justify-center gap-1.5 rounded-full bg-[#0070BA] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#005ea6] disabled:opacity-50"
                >
                  {busy === "paypal" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Banknote className="h-4 w-4" />
                  )}
                  PayPal
                </button>
              </div>
            </div>

            <p className="mt-3 text-center text-xs" style={{ color: "rgba(255,255,255,0.55)" }}>
              {wallet.balance == null
                ? "Loading your wallet…"
                : canAfford
                  ? `Balance: ${balance.toLocaleString()} coins`
                  : `You have ${balance.toLocaleString()} coins — need ${coinCost.toLocaleString()}`}
            </p>
          </>
        )}

        {error && (
          <p className="mt-2 text-center text-xs" style={{ color: RED }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
