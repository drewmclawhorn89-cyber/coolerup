import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Banknote,
  Coins,
  CreditCard,
  DollarSign,
  Loader2,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { StripeCardForm, type TokenizedCardResult } from "@/components/StripeCardForm";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, type CoinPack } from "@/lib/coins";
import {
  chargeCoinPackWithToken,
  coinPaymentStatus,
  createCoinVenmoOrder,
  type CoinPaymentStatus,
  type CoinVenmoOrderResult,
} from "@/lib/coins.functions";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }>;
type PayMethod = "venmo" | "gpay" | "applepay" | "cashapp" | "paypal" | "card";

/**
 * Buy coins without leaving a LIVE stream.
 *
 * Supports Venmo (default), Card, Apple Pay, Google Wallet, Cash App, and
 * PayPal (`PaymentIntent`, no Stripe Hosted Checkout).
 */
export function LiveCoinSheet({
  open,
  onOpenChange,
  balance,
  signedIn,
  onOrderCreated,
  onSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  balance: number | null;
  signedIn: boolean;
  onOrderCreated: (order: ReadyOrder) => void;
  onSignIn: () => void;
}) {
  const [status, setStatus] = useState<CoinPaymentStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [buying, setBuying] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod>("venmo");
  const [cardPack, setCardPack] = useState<CoinPack | null>(null);
  const [preparedWallets, setPreparedWallets] = useState<
    Record<string, PreparedWalletRequest | null>
  >({});

  useEffect(() => {
    if (!open) {
      setCardPack(null);
      setPreparedWallets({});
      return;
    }
    let alive = true;
    setLoadingStatus(true);
    coinPaymentStatus()
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch(() => {
        if (alive) setStatus(null);
      })
      .finally(() => {
        if (alive) setLoadingStatus(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open || (payMethod !== "gpay" && payMethod !== "applepay")) return;
    let alive = true;
    void Promise.all(
      COIN_PACKS.map(async (pack) => [
        pack.id,
        await prepareStripeWalletRequest(pack.cents, pack.label),
      ] as const),
    ).then((entries) => {
      if (alive) {
        setPreparedWallets(Object.fromEntries(entries));
      }
    });
    return () => {
      alive = false;
    };
  }, [open, payMethod]);

  const venmoReady = Boolean(status?.venmoConfigured && status.venmoRecipient);
  const recipient = status?.venmoRecipient ?? null;

  function finishDirectPurchase(coins: number): void {
    notifyCoinsChanged();
    toast.success(`+${coins.toLocaleString()} coins added!`);
    setCardPack(null);
    onOpenChange(false);
  }

  const executeCoinCharge =
    (pack: CoinPack) => (args: { paymentToken?: string; paymentIntentId?: string }) =>
      chargeCoinPackWithToken({
        data: { packId: pack.id, ...args },
      });

  async function buy(pack: CoinPack) {
    if (!signedIn) {
      onSignIn();
      return;
    }

    if (payMethod === "card") {
      setCardPack(pack);
      return;
    }

    if (payMethod === "gpay" || payMethod === "applepay") {
      setBuying(pack.id);
      try {
        const out =
          payMethod === "applepay"
            ? await payWithApplePayFlow({
                preparedWallet: preparedWallets[pack.id] ?? null,
                execute: executeCoinCharge(pack),
              })
            : await payWithGoogleWalletFlow({
                amountUsd: pack.cents / 100,
                label: pack.label,
                preparedWallet: preparedWallets[pack.id] ?? null,
                execute: executeCoinCharge(pack),
              });
        if (out.kind === "cancelled" || out.kind === "redirecting") return;
        if (out.kind === "error") {
          toast.error(out.message);
          return;
        }
        if (out.result.ok) {
          finishDirectPurchase(out.result.coins);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Payment failed");
      } finally {
        setBuying(null);
      }
      return;
    }

    if (payMethod === "cashapp" || payMethod === "paypal") {
      setBuying(pack.id);
      try {
        const out = await payWithAltMethodFlow({
          method: payMethod,
          item: { kind: "coin", packId: pack.id },
          amountCents: pack.cents,
          returnParams: {
            coolerup_pay: "coin",
            pack_id: pack.id,
          },
          returnPath: "/coins/recharge",
          confirmIntent: (paymentIntentId) => executeCoinCharge(pack)({ paymentIntentId }),
        });
        if (out.kind === "cancelled" || out.kind === "redirecting") return;
        if (out.kind === "direct_fallback") {
          window.open(out.url, "_blank", "noopener,noreferrer");
          toast.info(
            `Opened ${payMethod === "cashapp" ? "Cash App" : "PayPal"} — instant coin credit requires Stripe checkout.`,
          );
          return;
        }
        if (out.kind === "error") {
          toast.error(out.message);
          return;
        }
        if (out.result.ok) {
          finishDirectPurchase(out.result.coins);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Payment failed");
      } finally {
        setBuying(null);
      }
      return;
    }

    setBuying(pack.id);
    try {
      if (venmoReady) {
        const result = await createCoinVenmoOrder({ data: { packId: pack.id } });
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        onOrderCreated(result);
        return;
      }

      toast.error("Venmo isn't set up yet — try Card, Apple Pay, Google Wallet, Cash App, or PayPal.");
    } catch {
      toast.error("Couldn't start that purchase");
    } finally {
      setBuying(null);
    }
  }

  const handleCardToken = async (cardResult: TokenizedCardResult) => {
    if (!cardPack) return;
    const res = await runWithThreeDSecure(executeCoinCharge(cardPack), cardResult.token);
    if (!res.ok) {
      throw new Error(res.message);
    }
    finishDirectPurchase(res.coins);
  };

  const canBuy = payMethod !== "venmo" || venmoReady;

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        className="max-h-[82dvh] border-t border-white/10 bg-black/95 text-white backdrop-blur-xl focus:outline-none"
        aria-describedby={undefined}
      >
        <DrawerTitle className="sr-only">Buy coins</DrawerTitle>
        <DrawerDescription className="sr-only">
          Buy a coin pack with Card, Google Wallet, or Venmo without leaving the LIVE stream.
        </DrawerDescription>

        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-white/25" />

        <div className="overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 font-display text-2xl font-extrabold">
                <Coins className="h-5 w-5 text-yellow-400" /> Buy coins
              </p>
              <p className="mt-0.5 text-sm text-white/60">
                Your balance:{" "}
                <span className="font-extrabold text-yellow-400">
                  {balance == null ? "\u2014" : balance.toLocaleString()}
                </span>{" "}
                🪙
              </p>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Close"
              className="text-white/70 hover:bg-white/10 hover:text-white"
              onClick={() => onOpenChange(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {cardPack ? (
            <div className="mt-4 space-y-3">
              <StripeCardForm
                dark
                amountLabel={usdFromCents(cardPack.cents)}
                submitLabel={`Pay ${usdFromCents(cardPack.cents)}`}
                summaryText={`${cardPack.label} · ${usdFromCents(cardPack.cents)} one-time`}
                onCancel={() => setCardPack(null)}
                onToken={handleCardToken}
              />
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-white/5 p-1">
                {(
                  [
                    { id: "venmo", label: "Venmo", Icon: Wallet },
                    { id: "card", label: "Card", Icon: CreditCard },
                    { id: "applepay", label: "Apple Pay", Icon: Smartphone },
                    { id: "gpay", label: "Google Wallet", Icon: Wallet },
                    { id: "cashapp", label: "Cash App", Icon: DollarSign },
                    { id: "paypal", label: "PayPal", Icon: Banknote },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPayMethod(id)}
                    className={`flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-bold transition ${
                      payMethod === id
                        ? "bg-[#fe2c55] text-white"
                        : "text-white/65 hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>

              {loadingStatus && (
                <p className="mt-4 flex items-center gap-2 text-sm text-white/60">
                  <Loader2 className="h-4 w-4 animate-spin" /> Checking payment options…
                </p>
              )}

              {!loadingStatus && status && payMethod === "venmo" && !venmoReady && (
                <div className="mt-4 rounded-2xl border border-yellow-500/40 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
                  Venmo isn&apos;t configured on this deployment yet. Choose{" "}
                  <span className="font-bold">Card</span>,{" "}
                  <span className="font-bold">Apple Pay</span>,{" "}
                  <span className="font-bold">Google Wallet</span>,{" "}
                  <span className="font-bold">Cash App</span>, or{" "}
                  <span className="font-bold">PayPal</span> above.
                </div>
              )}

              <div className="mt-4 space-y-2">
                {COIN_PACKS.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    disabled={buying !== null || !canBuy}
                    onClick={() => void buy(pack)}
                    className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/5 p-3 text-left transition hover:border-[#fe2c55]/60 hover:bg-white/10 active:scale-[0.99] disabled:opacity-50"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-400">
                      <Coins className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-extrabold">
                        {pack.label}
                        {pack.badge && (
                          <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                            {pack.badge}
                          </span>
                        )}
                      </span>
                      <span className="text-xs text-white/55">
                        {usdFromCents(pack.cents)} one-time
                      </span>
                    </span>
                    {buying === pack.id ? (
                      <Loader2 className="h-5 w-5 animate-spin text-white/60" />
                    ) : (
                      <span className="flex items-center gap-1 rounded-full bg-[#fe2c55] px-3 py-1.5 text-xs font-extrabold text-white">
                        Buy
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {payMethod === "venmo" && venmoReady && recipient && (
                <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-white/50">
                  <Wallet className="h-3.5 w-3.5 text-[#3d95ce]" /> Pay with Venmo to{" "}
                  <span className="font-bold text-white/80">@{recipient}</span>
                </p>
              )}

              <p className="mt-4 flex items-start gap-2 rounded-2xl bg-white/5 p-3 text-xs text-white/55">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-400" />
                {payMethod === "venmo"
                  ? "You send the exact amount to the Coolerup Venmo account with a short order code in the note. Coins land once the payment is matched — usually within a few hours."
                  : "Card, Apple Pay, Google Wallet, Cash App, and PayPal payments credit your coins right away."}
              </p>

              <p className="mt-3 text-center text-[10px] text-white/35">
                100 coins = 50 diamonds = $0.50 for the streamer. Gifts are non-refundable.
              </p>

              {payMethod === "venmo" && venmoReady && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    window.open("https://venmo.com", "_blank", "noreferrer");
                  }}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-white/10 py-2.5 text-xs font-bold text-white/60"
                >
                  Open Venmo <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}
