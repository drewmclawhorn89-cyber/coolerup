import { useCallback, useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, Coins, Loader2, Lock, Sparkles, Wallet, X } from "lucide-react";
import { toast } from "sonner";
import { CoinVenmoSheet } from "@/components/CoinVenmoSheet";
import { VenmoFreeCoins } from "@/components/VenmoFreeCoins";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { COIN_PACKS, notifyCoinsChanged, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import { coinPaymentStatus, type CoinPaymentStatus, type CoinVenmoOrderResult } from "@/lib/coins.functions";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PENDING_PURCHASES_EVENT,
  PURCHASE_APPROVED_MESSAGE,
  WAITING_FOR_APPROVAL_MESSAGE,
  buildPendingPurchaseVenmoLinks,
  isUuid,
  type PendingPurchaseRow,
} from "@/lib/pendingPurchases";
import { myPendingPurchases } from "@/lib/pendingPurchases.functions";
import { PAYMENTS_UNAVAILABLE_MESSAGE, withPaymentTimeout } from "@/lib/paymentTimeout";
import { DEFAULT_VENMO_RECIPIENT } from "@/lib/venmo";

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

type ReadyOrder = Extract<CoinVenmoOrderResult, { ok: true }> & { packId?: string };

/**
 * Coin purchases via manual Venmo approval.
 *
 * Black background, white text, zero Stripe, no button tap color changes,
 * working Back/Close buttons, 10-second timeout inside checkout sheet.
 */
function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [payStatus, setPayStatus] = useState<CoinPaymentStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [pendingOrders, setPendingOrders] = useState<PendingPurchaseRow[]>([]);
  const [activeOrder, setActiveOrder] = useState<ReadyOrder | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const userId = auth.user?.id;
  const recipient = payStatus?.venmoRecipient ?? DEFAULT_VENMO_RECIPIENT;
  const venmoReady = payStatus ? Boolean(payStatus.venmoConfigured && recipient) : Boolean(recipient);
  const noMethodsAvailable = !checkingStatus && !venmoReady;

  useEffect(() => {
    let alive = true;
    setCheckingStatus(true);
    withPaymentTimeout(
      coinPaymentStatus().catch(() => null),
      4_000,
    )
      .then((status) => {
        if (alive) setPayStatus(status);
      })
      .catch(() => {
        if (alive) setPayStatus(null);
      })
      .finally(() => {
        if (alive) setCheckingStatus(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!userId) {
      setPendingOrders([]);
      return;
    }
    try {
      const rows = await myPendingPurchases({ data: { itemType: "coins" } });
      setPendingOrders(rows);
    } catch {
      // ignore offline read errors
    }
  }, [userId]);

  useEffect(() => {
    void refreshOrders();
    const onChange = () => {
      void refreshOrders();
      void wallet.refresh();
    };
    window.addEventListener(PENDING_PURCHASES_EVENT, onChange);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (isUuid(userId) && typeof supabase.channel === "function") {
      try {
        channel = supabase
          .channel(`coins-pending:${userId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              void refreshOrders();
              void wallet.refresh();
              notifyCoinsChanged();
            },
          )
          .subscribe();
      } catch {
        // Realtime optional
      }
    }
    return () => {
      window.removeEventListener(PENDING_PURCHASES_EVENT, onChange);
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [userId, refreshOrders, wallet]);

  const hasPending = pendingOrders.some((o) => o.status === "pending");

  useEffect(() => {
    if (!userId || !hasPending) return;
    const timer = window.setInterval(() => {
      void refreshOrders();
      void wallet.refresh();
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [userId, hasPending, refreshOrders, wallet]);

  const goBackToFeed = () => {
    void navigate({ to: "/" });
  };

  function handleBuyPack(pack: CoinPack) {
    if (!auth.user) {
      void auth.signIn();
      return;
    }
    const links = buildPendingPurchaseVenmoLinks({
      recipient,
      amountCents: pack.cents,
      note: `Coolerup ${pack.label}`,
    });
    setActiveOrder({
      ok: true,
      orderId: "",
      referenceCode: "",
      packId: pack.id,
      amountCents: pack.cents,
      amountUsd: links.amountUsd,
      note: `Coolerup ${pack.label}`,
      recipient: links.recipient,
      venmoUrl: links.venmoUrl,
      appUrl: links.appUrl,
    });
    setSheetOpen(true);
  }

  return (
    <div className="mx-auto min-h-dvh w-full max-w-lg bg-black pb-24 text-white">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/15 bg-black px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back"
            onClick={goBackToFeed}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-white">Recharge coins</h1>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={goBackToFeed}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="space-y-5 px-4 pt-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#fe2c55] to-[#7a1030] p-5 text-white shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/75">Your balance</p>
          <p className="mt-1 flex items-baseline gap-2 font-display text-4xl font-extrabold text-white">
            {wallet.balance == null ? "—" : wallet.balance.toLocaleString()}
            <span className="text-xl">🪙</span>
          </p>
          <p className="mt-2 text-xs text-white/80">
            {auth.user
              ? "Coins save to your account across iPhone, Android, and web. 100 coins = 50 diamonds for the streamer."
              : "Sign in to buy coins."}
          </p>
        </section>

        <section className="rounded-3xl border border-white/20 bg-black p-4">
          <h2 className="mb-2 text-sm font-extrabold text-white">Free coins</h2>
          <VenmoFreeCoins />
        </section>

        {noMethodsAvailable ? (
          <section className="space-y-4 rounded-2xl border border-white/20 bg-black p-5 text-center">
            <p className="text-sm font-semibold text-white">{PAYMENTS_UNAVAILABLE_MESSAGE}</p>
            <button
              type="button"
              onClick={goBackToFeed}
              className="h-11 w-full rounded-xl border border-white/25 bg-black text-sm font-bold text-white"
            >
              Close
            </button>
          </section>
        ) : (
          <>
            {checkingStatus && (
              <div className="flex items-center gap-2 text-sm text-white/70">
                <Loader2 className="h-4 w-4 animate-spin" /> Checking Venmo…
              </div>
            )}

            <section className="space-y-3">
              {COIN_PACKS.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  onClick={() => handleBuyPack(pack)}
                  className="flex w-full items-center gap-4 rounded-2xl border border-white/20 bg-black p-4 text-left text-white"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-400">
                    <Coins className="h-6 w-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-extrabold text-white">
                      {pack.label}
                      {pack.badge && (
                        <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                          {pack.badge}
                        </span>
                      )}
                    </span>
                    <span className="text-sm text-white/70">
                      {usdFromCents(pack.cents)} one-time
                    </span>
                  </span>
                  <span className="rounded-full bg-[#fe2c55] px-4 py-2 text-xs font-extrabold text-white">
                    Buy
                  </span>
                </button>
              ))}
            </section>

            {venmoReady && recipient && (
              <p className="flex items-center justify-center gap-1.5 text-xs text-white/70">
                <Wallet className="h-3.5 w-3.5 text-white" /> Pay with Venmo to{" "}
                <span className="font-bold text-white">@{recipient}</span>
              </p>
            )}
          </>
        )}

        {pendingOrders.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-extrabold text-white">Your orders</h2>
            {pendingOrders.slice(0, 8).map((order) => {
              const statusText =
                order.status === "approved"
                  ? PURCHASE_APPROVED_MESSAGE
                  : order.status === "declined"
                    ? PAYMENT_NOT_FOUND_MESSAGE
                    : WAITING_FOR_APPROVAL_MESSAGE;
              const toneClass =
                order.status === "approved"
                  ? "border-emerald-500/40 text-emerald-400"
                  : order.status === "declined"
                    ? "border-red-500/40 text-red-400"
                    : "border-amber-500/40 text-amber-300";
              const pack = COIN_PACKS.find((p) => p.id === (order.metadata.packId || order.item_id));
              return (
                <article
                  key={order.id}
                  className="rounded-xl border border-white/20 bg-black p-3 text-white"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-white">{order.item_label}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${toneClass}`}>
                      {statusText}
                    </span>
                    <span className="ml-auto text-xs text-white/70">
                      ${order.amount.toFixed(2)}
                    </span>
                  </div>
                  {order.status === "declined" && pack && (
                    <button
                      type="button"
                      onClick={() => handleBuyPack(pack)}
                      className="mt-2 rounded-lg border border-white/25 bg-black px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Try again
                    </button>
                  )}
                </article>
              );
            })}
            {hasPending && (
              <p className="flex items-center gap-1.5 text-[11px] text-white/70">
                <Loader2 className="h-3 w-3 animate-spin" /> {WAITING_FOR_APPROVAL_MESSAGE}…
              </p>
            )}
          </section>
        )}

        <section className="rounded-2xl border border-white/20 bg-black p-4 text-sm text-white/75">
          <p className="mb-2 flex items-center gap-2 font-bold text-white">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Tap Buy to see Venmo
              payment instructions and exact amount.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Tap I Paid after sending
              on Venmo to request approval.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Coins credit to your
              account across every device once approved.
            </li>
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed border-white/25 bg-black p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-white">
            <Sparkles className="h-4 w-4 text-[#fe2c55]" /> Sending gifts
          </p>
          <p className="mt-1 text-white/75">
            Open any LIVE stream and tap the pink 🎁 button. Coins are deducted when the gift sends,
            and the streamer earns diamonds at 100 coins = 50 diamonds = $0.50.
          </p>
        </section>
      </div>

      <CoinVenmoSheet
        order={activeOrder}
        userId={auth.user?.id}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSubmitted={() => {
          void refreshOrders();
          void wallet.refresh();
          toast.success(WAITING_FOR_APPROVAL_MESSAGE);
        }}
      />
    </div>
  );
}
