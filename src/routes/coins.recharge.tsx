import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  Check,
  Coins,
  CreditCard,
  DollarSign,
  Loader2,
  Lock,
  Smartphone,
  Sparkles,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { CoinVenmoSheet } from "@/components/CoinVenmoSheet";
import { StripeCardForm, type TokenizedCardResult } from "@/components/StripeCardForm";
import { VenmoFreeCoins } from "@/components/VenmoFreeCoins";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import {
  chargeCoinPackWithToken,
  coinPaymentStatus,
  confirmCoinPurchase,
  createCoinVenmoOrder,
  myCoinVenmoOrders,
  type CoinPaymentStatus,
  type CoinVenmoOrderResult,
  type VenmoOrderRow,
} from "@/lib/coins.functions";
import { prepareStripeWalletRequest, type PreparedWalletRequest } from "@/lib/stripeClient";
import {
  payWithAltMethodFlow,
  payWithApplePayFlow,
  payWithGoogleWalletFlow,
  runWithThreeDSecure,
} from "@/lib/walletPay";
import {
  amountString,
  buildVenmoNote,
  isVenmoOrderOpen,
  venmoAppUrl,
  venmoPayUrl,
  venmoStatusLabel,
  venmoStatusTone,
} from "@/lib/venmo";

export const Route = createFileRoute("/coins/recharge")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Recharge coins — Coolerup" },
      { name: "description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:title", content: "Recharge coins \u2014 Coolerup" },
      { property: "og:description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: RechargePage,
});

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }>;
type PayMethod = "card" | "applepay" | "gpay" | "cashapp" | "paypal" | "venmo";

/** Rebuild a sheet payload from a stored order so "try again" works. */
function orderFromRow(row: VenmoOrderRow, recipient: string): ReadyOrder {
  const link = {
    handle: recipient,
    cents: row.amount_cents,
    referenceCode: row.reference_code,
  };
  return {
    ok: true,
    orderId: row.id,
    referenceCode: row.reference_code,
    amountCents: row.amount_cents,
    amountUsd: amountString(row.amount_cents),
    note: buildVenmoNote(row.reference_code),
    recipient,
    venmoUrl: venmoPayUrl(link),
    appUrl: venmoAppUrl(link),
  };
}

const TONE_CLASS: Record<string, string> = {
  pending: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-300",
  good: "bg-green-500/15 text-green-700 dark:text-green-300",
  bad: "bg-destructive/15 text-destructive",
  muted: "bg-muted text-muted-foreground",
};

/**
 * Coin purchases.
 *
 * Buyers can pay immediately with Card (Stripe PaymentIntent) or Google Wallet,
 * or pay via Venmo with an order code. Zero Stripe Hosted Checkout Sessions.
 */
function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod>("card");
  const [cardPack, setCardPack] = useState<CoinPack | null>(null);
  const [buying, setBuying] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [orders, setOrders] = useState<VenmoOrderRow[]>([]);
  const [activeOrder, setActiveOrder] = useState<ReadyOrder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [preparedWallets, setPreparedWallets] = useState<
    Record<string, PreparedWalletRequest | null>
  >({});
  const seenPaid = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (payMethod !== "gpay" && payMethod !== "applepay") return;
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
  }, [payMethod]);

  const params = useMemo(
    () =>
      typeof window === "undefined"
        ? new URLSearchParams()
        : new URLSearchParams(window.location.search),
    [],
  );
  const sessionId = params.get("session_id");
  const canceled = params.get("canceled");
  const coolerupPay = params.get("coolerup_pay");
  const returnedPackId = params.get("pack_id");
  const returnedPaymentIntent = params.get("payment_intent");
  const redirectStatus = params.get("redirect_status");

  const userId = auth.user?.id;
  const recipient = payStatus?.venmoRecipient ?? null;
  const venmoReady = Boolean(payStatus?.venmoConfigured && recipient);

  useEffect(() => {
    let alive = true;
    coinPaymentStatus()
      .then((status) => {
        if (alive) setPayStatus(status);
      })
      .catch(() => {
        if (alive) setPayStatus(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (canceled) toast.message("Checkout canceled — no coins were bought");
  }, [canceled]);

  const refreshOrders = useCallback(async () => {
    if (!userId) {
      setOrders([]);
      return;
    }
    try {
      const rows = await myCoinVenmoOrders();
      setOrders(rows);
    } catch {
      // A failed poll shouldn't wipe the list or shout at the user.
    }
  }, [userId]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders]);

  // Announce a freshly approved order once, then refresh the wallet.
  useEffect(() => {
    let gained = false;
    for (const order of orders) {
      if (order.status !== "paid") continue;
      if (seenPaid.current.has(order.id)) continue;
      seenPaid.current.add(order.id);
      gained = true;
      toast.success(`+${order.coins.toLocaleString()} coins added`);
    }
    if (gained) {
      notifyCoinsChanged();
      void wallet.refresh();
    }
  }, [orders, wallet]);

  const hasOpenOrder = orders.some((o) => isVenmoOrderOpen(o.status));

  useEffect(() => {
    if (!userId || !hasOpenOrder) return;
    const timer = setInterval(() => void refreshOrders(), 8000);
    return () => clearInterval(timer);
  }, [userId, hasOpenOrder, refreshOrders]);

  const setWalletBalance = wallet.setBalance;

  useEffect(() => {
    if (!sessionId || !userId) return;
    let alive = true;
    setConfirming(true);
    confirmCoinPurchase({ data: { sessionId } })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          toast.success(
            result.alreadyCredited
              ? `Already added — you have ${result.balance.toLocaleString()} coins`
              : `+${result.coins.toLocaleString()} coins added`,
          );
          setWalletBalance(result.balance);
          notifyCoinsChanged();
          void navigate({ to: "/coins/recharge", replace: true });
        } else {
          toast.error(result.message);
        }
      })
      .catch(() => {
        if (alive) toast.error("Couldn't confirm that payment");
      })
      .finally(() => {
        if (alive) setConfirming(false);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, userId, navigate, setWalletBalance]);

  useEffect(() => {
    if (coolerupPay !== "coin" || !returnedPackId || !returnedPaymentIntent || !userId) return;
    if (redirectStatus === "failed" || redirectStatus === "canceled") {
      toast.info("Coin payment was canceled or did not complete.");
      void navigate({ to: "/coins/recharge", replace: true });
      return;
    }
    let alive = true;
    setConfirming(true);
    chargeCoinPackWithToken({
      data: { packId: returnedPackId, paymentIntentId: returnedPaymentIntent },
    })
      .then((result) => {
        if (!alive) return;
        if (result.ok) {
          toast.success(`+${result.coins.toLocaleString()} coins added!`);
          setWalletBalance(result.balance);
          notifyCoinsChanged();
        } else {
          toast.error(result.message);
        }
        void navigate({ to: "/coins/recharge", replace: true });
      })
      .catch(() => {
        if (alive) toast.error("Couldn't confirm that coin payment");
      })
      .finally(() => {
        if (alive) setConfirming(false);
      });
    return () => {
      alive = false;
    };
  }, [
    coolerupPay,
    returnedPackId,
    returnedPaymentIntent,
    redirectStatus,
    userId,
    navigate,
    setWalletBalance,
  ]);

  function requireSignIn(): boolean {
    if (auth.user) return true;
    auth.signIn();
    return false;
  }

  function finishDirectPurchase(balance: number, coins: number): void {
    setWalletBalance(balance);
    notifyCoinsChanged();
    toast.success(`+${coins.toLocaleString()} coins added!`);
    setCardPack(null);
  }

  const executeCoinCharge =
    (pack: CoinPack) => (args: { paymentToken?: string; paymentIntentId?: string }) =>
      chargeCoinPackWithToken({
        data: { packId: pack.id, ...args },
      });

  async function handleBuyPack(pack: CoinPack) {
    if (!requireSignIn()) return;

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
          finishDirectPurchase(out.result.balance, out.result.coins);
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
          finishDirectPurchase(out.result.balance, out.result.coins);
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
      const result = await createCoinVenmoOrder({ data: { packId: pack.id } });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setActiveOrder(result);
      setSheetOpen(true);
      void refreshOrders();
    } catch {
      toast.error("Couldn't start that order");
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
    finishDirectPurchase(res.balance, res.coins);
  };

  function resumeOrder(row: VenmoOrderRow) {
    if (!recipient) return;
    setActiveOrder(orderFromRow(row, recipient));
    setSheetOpen(true);
  }

  const visibleOrders = orders.filter((o) => o.status !== "canceled").slice(0, 5);
  const canBuy = payMethod !== "venmo" || venmoReady;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-lg bg-background pb-24">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b bg-background/90 px-4 py-3 backdrop-blur">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Back"
          onClick={() => void navigate({ to: "/" })}
        >
          <ArrowLeft />
        </Button>
        <h1 className="font-display text-lg font-extrabold">Recharge coins</h1>
      </header>

      <div className="space-y-5 px-4 pt-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#fe2c55] to-[#7a1030] p-5 text-white shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/70">
            Your balance
          </p>
          <p className="mt-1 flex items-baseline gap-2 font-display text-4xl font-extrabold">
            {wallet.balance == null ? "—" : wallet.balance.toLocaleString()}
            <span className="text-xl">🪙</span>
          </p>
          <p className="mt-2 text-xs text-white/75">
            {auth.user
              ? "Coins never expire. 100 coins = 50 diamonds for the streamer."
              : "Sign in to buy coins."}
          </p>
        </section>

        <section className="rounded-3xl border border-[#3D95CE]/30 bg-[#3D95CE]/5 p-4">
          <h2 className="mb-2 text-sm font-extrabold">Free coins</h2>
          <VenmoFreeCoins />
        </section>

        {confirming && (
          <div className="flex items-center gap-2 rounded-2xl bg-secondary px-4 py-3 text-sm font-bold">
            <Loader2 className="h-4 w-4 animate-spin" /> Confirming your payment…
          </div>
        )}

        <section className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Payment method
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: "card", label: "Card", Icon: CreditCard },
                { id: "applepay", label: "Apple Pay", Icon: Smartphone },
                { id: "gpay", label: "Google Wallet", Icon: Wallet },
                { id: "cashapp", label: "Cash App", Icon: DollarSign },
                { id: "paypal", label: "PayPal", Icon: Banknote },
                { id: "venmo", label: "Venmo", Icon: Wallet },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setPayMethod(id)}
                className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2.5 text-xs font-bold transition ${
                  payMethod === id
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-card text-muted-foreground hover:border-primary/50"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        </section>

        {payStatus && payMethod === "venmo" && !venmoReady && (
          <div className="rounded-2xl border border-yellow-500/40 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-900 dark:text-yellow-200">
            Venmo isn&apos;t configured on this deployment yet. Pick{" "}
            <span className="font-bold">Card</span>,{" "}
            <span className="font-bold">Apple Pay</span>,{" "}
            <span className="font-bold">Google Wallet</span>,{" "}
            <span className="font-bold">Cash App</span>, or{" "}
            <span className="font-bold">PayPal</span> above.
          </div>
        )}

        <section className="space-y-3">
          {COIN_PACKS.map((pack) => (
            <button
              key={pack.id}
              type="button"
              disabled={buying !== null || !canBuy}
              onClick={() => void handleBuyPack(pack)}
              className="flex w-full items-center gap-4 rounded-2xl border bg-card p-4 text-left transition hover:border-[#fe2c55]/60 hover:bg-secondary disabled:opacity-60"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-500">
                <Coins className="h-6 w-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 font-extrabold">
                  {pack.label}
                  {pack.badge && (
                    <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                      {pack.badge}
                    </span>
                  )}
                </span>
                <span className="text-sm text-muted-foreground">
                  {usdFromCents(pack.cents)} one-time
                </span>
              </span>
              {buying === pack.id ? (
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              ) : (
                <span className="rounded-full bg-[#fe2c55] px-4 py-2 text-xs font-extrabold text-white">
                  Buy
                </span>
              )}
            </button>
          ))}
        </section>

        {payMethod === "venmo" && venmoReady && recipient && (
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <Wallet className="h-3.5 w-3.5 text-[#3d95ce]" /> Paid with Venmo to{" "}
            <span className="font-bold text-foreground">@{recipient}</span>
          </p>
        )}

        {visibleOrders.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-extrabold">Your orders</h2>
            {visibleOrders.map((order) => {
              const tone = venmoStatusTone(order.status);
              const canRetry = order.status === "rejected" && venmoReady;
              return (
                <article key={order.id} className="rounded-xl border border-border bg-card p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-sm font-bold">{order.reference_code}</code>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        TONE_CLASS[tone] ?? TONE_CLASS["muted"]
                      }`}
                    >
                      {venmoStatusLabel(order.status)}
                    </span>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {order.coins.toLocaleString()} coins · {usdFromCents(order.amount_cents)}
                    </span>
                  </div>
                  {order.admin_note && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Admin: “{order.admin_note}”
                    </p>
                  )}
                  {canRetry && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2"
                      onClick={() => resumeOrder(order)}
                    >
                      Send payment details again
                    </Button>
                  )}
                </article>
              );
            })}
            {hasOpenOrder && (
              <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> Checking for your payment…
              </p>
            )}
          </section>
        )}

        <section className="rounded-2xl bg-secondary p-4 text-sm text-muted-foreground">
          <p className="mb-2 flex items-center gap-2 font-bold text-foreground">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Pay instantly with Card,
              Apple Pay, Google Wallet, Cash App, or PayPal — or send the exact amount with an order
              code via Venmo.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Instant payment methods
              credit coins right away; Venmo orders arrive once matched.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> You must be 13+ to buy
              coins.
            </li>
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed p-4 text-sm">
          <p className="flex items-center gap-2 font-bold">
            <Sparkles className="h-4 w-4 text-[#fe2c55]" /> Sending gifts
          </p>
          <p className="mt-1 text-muted-foreground">
            Open any LIVE stream and tap the pink 🎁 button. Coins are deducted when the gift sends,
            and the streamer earns diamonds at 100 coins = 50 diamonds = $0.50.
          </p>
        </section>
      </div>

      <Dialog open={Boolean(cardPack)} onOpenChange={(open) => !open && setCardPack(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Pay with Card</DialogTitle>
            <DialogDescription>
              {cardPack ? `${cardPack.label} · ${usdFromCents(cardPack.cents)} one-time` : ""}
            </DialogDescription>
          </DialogHeader>
          {cardPack ? (
            <StripeCardForm
              amountLabel={usdFromCents(cardPack.cents)}
              submitLabel={`Pay ${usdFromCents(cardPack.cents)}`}
              onCancel={() => setCardPack(null)}
              onToken={handleCardToken}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <CoinVenmoSheet
        order={activeOrder}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSubmitted={() => void refreshOrders()}
      />
    </div>
  );
}
