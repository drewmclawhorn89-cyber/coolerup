import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Coins,
  CreditCard,
  Loader2,
  Lock,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CoinVenmoSheet } from "@/components/CoinVenmoSheet";
import { VenmoFreeCoins } from "@/components/VenmoFreeCoins";
import { CardCheckoutForm } from "@/components/CardCheckoutForm";
import { useAuth } from "@/hooks/useAuth";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import {
  coinPaymentStatus,
  confirmCoinPaymentIntent,
  confirmCoinPurchase,
  createCoinCheckout,
  createCoinPaymentIntent,
  createCoinVenmoOrder,
  myCoinVenmoOrders,
  type CoinPaymentStatus,
  type CoinVenmoOrderResult,
  type VenmoOrderRow,
} from "@/lib/coins.functions";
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
  head: () => ({
    meta: [
      { title: "Recharge coins — Coolerup" },
      { name: "description", content: "Buy Coolerup coins to send LIVE gifts." },
    ],
  }),
  component: RechargePage,
});

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }>;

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
 * Buyers can choose Venmo or a credit/debit card (inline Stripe Card Element +
 * Stripe Checkout fallback when configured).
 */
function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [payMethod, setPayMethod] = useState<"venmo" | "card">("venmo");
  const [buying, setBuying] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [orders, setOrders] = useState<VenmoOrderRow[]>([]);
  const [activeOrder, setActiveOrder] = useState<ReadyOrder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedCardPack, setSelectedCardPack] = useState<CoinPack | null>(null);
  const seenPaid = useRef<Set<string>>(new Set());

  const params = useMemo(
    () =>
      typeof window === "undefined"
        ? new URLSearchParams()
        : new URLSearchParams(window.location.search),
    [],
  );
  const sessionId = params.get("session_id");
  const canceled = params.get("canceled");

  const userId = auth.user?.id;
  const recipient = payStatus?.venmoRecipient ?? null;
  const venmoReady = Boolean(payStatus?.venmoConfigured && recipient);
  const cardReady = Boolean(payStatus?.stripeConfigured);

  useEffect(() => {
    let alive = true;
    coinPaymentStatus()
      .then((status) => {
        if (!alive) return;
        setPayStatus(status);
        if (!(status.venmoConfigured && status.venmoRecipient) && status.stripeConfigured) {
          setPayMethod("card");
        }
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

  function requireSignIn(): boolean {
    if (auth.user) return true;
    auth.signIn();
    return false;
  }

  async function startVenmo(packId: string) {
    if (!requireSignIn()) return;
    setBuying(packId);
    try {
      const result = await createCoinVenmoOrder({ data: { packId } });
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

  function startCardPurchase(pack: CoinPack) {
    if (!requireSignIn()) return;
    setSelectedCardPack(pack);
  }

  function resumeOrder(row: VenmoOrderRow) {
    if (!recipient) return;
    setActiveOrder(orderFromRow(row, recipient));
    setSheetOpen(true);
  }

  const visibleOrders = orders.filter((o) => o.status !== "canceled").slice(0, 5);
  const lastCoinsCreditRef = useRef<{ coins: number; balance: number } | null>(null);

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

        {payStatus && !venmoReady && !cardReady && (
          <div className="rounded-2xl border border-yellow-500/40 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-900 dark:text-yellow-200">
            Payments aren&apos;t configured on this deployment yet. Add{" "}
            <code className="font-mono text-xs">STRIPE_SECRET_KEY</code> /{" "}
            <code className="font-mono text-xs">VITE_STRIPE_PUBLISHABLE_KEY</code> or{" "}
            <code className="font-mono text-xs">VENMO_RECIPIENT</code> to turn on coin purchases.
          </div>
        )}

        {/* Payment method toggle */}
        <div className="grid grid-cols-2 gap-2 rounded-2xl bg-secondary p-1">
          <button
            type="button"
            onClick={() => setPayMethod("venmo")}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition ${
              payMethod === "venmo"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Wallet className="h-4 w-4 text-[#3d95ce]" />
            Venmo
          </button>
          <button
            type="button"
            onClick={() => setPayMethod("card")}
            className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition ${
              payMethod === "card"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CreditCard className="h-4 w-4 text-[#fe2c55]" />
            Card
          </button>
        </div>

        <section className="space-y-3">
          {COIN_PACKS.map((pack) => (
            <button
              key={pack.id}
              type="button"
              disabled={buying !== null}
              onClick={() =>
                void (payMethod === "card"
                  ? startCardPurchase(pack)
                  : venmoReady
                    ? startVenmo(pack.id)
                    : startCardPurchase(pack))
              }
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
                  {payMethod === "card" ? "Pay by card" : "Buy"}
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

        {payMethod === "card" && (
          <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <CreditCard className="h-3.5 w-3.5 text-[#fe2c55]" /> Instant delivery with Visa,
            Mastercard, Amex, or debit card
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
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Card payments add coins
              to your balance immediately after verification.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" /> Or pay with Venmo — send
              the exact amount and order code, and coins land once matched.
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

      <CoinVenmoSheet
        order={activeOrder}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSubmitted={() => void refreshOrders()}
      />

      {selectedCardPack && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 p-3 sm:items-center"
          onClick={() => setSelectedCardPack(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Buy ${selectedCardPack.label} with card`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-card-foreground shadow-xl"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-[#fe2c55]">
                  Coin pack checkout
                </p>
                <h2 className="text-lg font-extrabold">{selectedCardPack.label}</h2>
              </div>
              <button
                type="button"
                aria-label="Close card checkout"
                onClick={() => setSelectedCardPack(null)}
                className="rounded-full p-1 text-muted-foreground hover:bg-secondary"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <CardCheckoutForm
              title={selectedCardPack.label}
              amountCents={selectedCardPack.cents}
              theme="light"
              publishableKeyHint={payStatus?.publishableKey}
              submitLabel={`Pay ${usdFromCents(selectedCardPack.cents)}`}
              onCreateIntent={async () => {
                const res = await createCoinPaymentIntent({
                  data: { packId: selectedCardPack.id },
                });
                if (!res.ok) return { ok: false, configured: res.configured, message: res.message };
                return {
                  ok: true,
                  clientSecret: res.clientSecret,
                  publishableKey: res.publishableKey,
                  meta: { purchaseId: res.purchaseId },
                };
              }}
              onConfirmPayment={async (paymentIntentId, meta) => {
                const purchaseId = String(meta?.["purchaseId"] ?? "");
                const res = await confirmCoinPaymentIntent({
                  data: { purchaseId, paymentIntentId },
                });
                if (!res.ok) return { ok: false, message: res.message };
                lastCoinsCreditRef.current = { coins: res.coins, balance: res.balance };
                return { ok: true };
              }}
              onHostedCheckout={async () => {
                const res = await createCoinCheckout({ data: { packId: selectedCardPack.id } });
                if (!res.ok) return { ok: false, message: res.message };
                return { ok: true, url: res.url };
              }}
              onSuccess={() => {
                const credited = lastCoinsCreditRef.current;
                if (credited) {
                  setWalletBalance(credited.balance);
                  notifyCoinsChanged();
                  toast.success(`+${credited.coins.toLocaleString()} coins added`);
                } else {
                  notifyCoinsChanged();
                  void wallet.refresh();
                  toast.success("Coins added!");
                }
                lastCoinsCreditRef.current = null;
                setSelectedCardPack(null);
              }}
              onCancel={() => setSelectedCardPack(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
