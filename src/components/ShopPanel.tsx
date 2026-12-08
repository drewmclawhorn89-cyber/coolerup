import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Ticket,
} from "lucide-react";
import { toast } from "sonner";
import { SHOP_ITEMS, equip, useEquipped, type ShopItem } from "@/lib/shop";
import { useExclusiveShopUnlocked } from "@/lib/subscriptions";
import {
  GIFT_CARDS,
  GIFT_CARD_TAGS,
  formatUsd,
  giftCardById,
  maskCode,
  type GiftCardBrand,
  type GiftCardOrder,
  type GiftCardTag,
} from "@/lib/giftcards";
import {
  SUBSCRIPTION_GIFT_CARDS,
  SUBSCRIPTION_GIFT_MONTHS,
  isCoolerupSubGiftOrder,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import { redeemCode } from "@/lib/codes";
import {
  PAYMENT_NOT_FOUND_MESSAGE,
  PENDING_PURCHASES_EVENT,
  WAITING_FOR_APPROVAL_MESSAGE,
  isUuid,
} from "@/lib/pendingPurchases";
import { GiftCardSheet } from "@/components/GiftCardSheet";
import { SubscriptionGiftCardSheet } from "@/components/SubscriptionGiftCardSheet";
import { supabase } from "@/integrations/supabase/client";

export function ShopPanel({
  handle,
  userId,
  posts,
  onSignIn,
}: {
  handle: string | null;
  userId?: string | null | undefined;
  posts: number;
  onSignIn?: () => void;
}) {
  const eq = useEquipped(handle);
  const exclusiveTopsAndNames = useExclusiveShopUnlocked(handle);

  const visaCard = giftCardById("visa-prepaid") ?? null;
  const [selectedCard, setSelectedCard] = useState<GiftCardBrand | null>(null);
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [selectedSubCard, setSelectedSubCard] = useState<SubscriptionGiftCard | null>(null);
  const [selectedSubMonths, setSelectedSubMonths] = useState<SubscriptionGiftMonths | null>(null);
  const [completedSubOrder, setCompletedSubOrder] = useState<GiftCardOrder | null>(null);
  const [redeemingOrderId, setRedeemingOrderId] = useState<string | null>(null);
  const [tag, setTag] = useState<GiftCardTag>("all");
  const [orders, setOrders] = useState<GiftCardOrder[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchOrders = useCallback(async () => {
    if (!handle) {
      setOrders([]);
      return;
    }
    const { data } = await supabase
      .from("gift_card_orders")
      .select("id, card_id, card_name, amount_cents, recipient_email, status, code, redemption_url, created_at")
      .order("created_at", { ascending: false })
      .limit(12);
    if (data) {
      setOrders(data as unknown as GiftCardOrder[]);
    }
  }, [handle]);

  useEffect(() => {
    void fetchOrders();
    if (!handle) return;

    const onChange = () => void fetchOrders();
    window.addEventListener(PENDING_PURCHASES_EVENT, onChange);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (isUuid(userId) && typeof supabase.channel === "function") {
      try {
        channel = supabase
          .channel(`shop-gift-orders:${userId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "pending_purchases",
              filter: `user_id=eq.${userId}`,
            },
            () => void fetchOrders(),
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "gift_card_orders",
              filter: `user_id=eq.${userId}`,
            },
            () => void fetchOrders(),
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
  }, [handle, userId, fetchOrders]);

  const hasPendingOrders = orders.some((o) => o.status === "pending");

  useEffect(() => {
    if (!handle || !hasPendingOrders) return;
    const timer = window.setInterval(() => void fetchOrders(), 6_000);
    return () => window.clearInterval(timer);
  }, [handle, hasPendingOrders, fetchOrders]);

  const openCheckout = (card: GiftCardBrand, amount?: number) => {
    setSelectedCard(card);
    setSelectedAmount(amount ?? null);
  };

  const openSubCheckout = (card: SubscriptionGiftCard, months?: SubscriptionGiftMonths) => {
    setCompletedSubOrder(null);
    setSelectedSubCard(card);
    setSelectedSubMonths(months ?? 1);
  };

  const redeemPurchasedCode = async (order: GiftCardOrder) => {
    if (!order.code) return;
    if (!handle) {
      toast.error("Sign in to redeem this code");
      onSignIn?.();
      return;
    }
    setRedeemingOrderId(order.id);
    try {
      const res = await redeemCode(order.code, handle);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `${res.planLabel} unlocked for ${res.months} ${res.months === 1 ? "month" : "months"}!`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't redeem code");
    } finally {
      setRedeemingOrderId(null);
    }
  };

  const filteredGiftCards =
    tag === "all" ? GIFT_CARDS : GIFT_CARDS.filter((card) => card.tags.includes(tag));

  const copyOrderCode = async (order: GiftCardOrder) => {
    if (!order.code) return;
    try {
      await navigator.clipboard.writeText(order.code);
      setCopiedId(order.id);
      toast.success("Gift card code copied");
      setTimeout(() => setCopiedId((cur) => (cur === order.id ? null : cur)), 2000);
    } catch {
      toast.error("Couldn't copy code");
    }
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isUnlocked = (item: ShopItem) =>
    posts >= item.need || (exclusiveTopsAndNames && (item.kind === "top" || item.kind === "name"));

  const toggle = (item: ShopItem) => {
    if (!handle) {
      toast.error("Sign in to use the shop");
      onSignIn?.();
      return;
    }
    if (!isUnlocked(item)) {
      toast.error(`Post ${item.need - posts} more to unlock ${item.label}`);
      return;
    }
    const on = eq[item.kind] === item.id;
    equip(handle, on ? null : item, item.kind);
    toast.success(on ? `${item.label} removed` : `${item.label} equipped`);
  };

  const section = (kind: ShopItem["kind"], title: string) => (
    <section>
      <h3 className="mb-2 font-display text-lg text-white">{title}</h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {SHOP_ITEMS.filter((i) => i.kind === kind).map((item) => {
          const unlocked = isUnlocked(item);
          const locked = !unlocked;
          const unlockedByPlan = posts < item.need && unlocked;
          const on = eq[kind] === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => toggle(item)}
              className={`flex flex-col items-center gap-1 rounded-2xl border bg-black p-4 text-center text-white ${
                on ? "border-white" : "border-white/20"
              } ${locked ? "opacity-60" : ""}`}
            >
              <span className="text-4xl">{item.emoji}</span>
              <span className={`font-bold ${kind === "name" ? item.className : ""}`}>
                {item.label}
              </span>
              <span className="flex items-center gap-1 text-xs text-white/65">
                {locked ? (
                  <>
                    <Lock className="h-3 w-3" /> Post {item.need} video{item.need === 1 ? "" : "s"}
                  </>
                ) : on ? (
                  "Equipped"
                ) : unlockedByPlan ? (
                  "Unlocked with plan · tap to equip"
                ) : (
                  "Unlocked · tap to equip"
                )}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 bg-black p-4 pb-28 text-white md:p-10">
      <div>
        <h2 className="font-display text-2xl text-white md:text-3xl">Shop</h2>
        <p className="text-sm text-white/70">
          Buy Coolerup subscription gift cards, real Visa Prepaid gift cards, and retailer gift
          cards with Venmo — or equip profile unlocks from your {posts} video{posts === 1 ? "" : "s"}.
        </p>
      </div>

      {/* Coolerup Subscription Gift Cards */}
      <section aria-labelledby="coolerup-sub-gift-cards-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-white/75">
              <Ticket className="h-3.5 w-3.5" />
              Coolerup Subscription Codes
            </div>
            <h3
              id="coolerup-sub-gift-cards-heading"
              className="mt-0.5 font-display text-xl font-bold text-white sm:text-2xl"
            >
              Coolerup Subscription Gift Cards
            </h3>
            <p className="text-xs text-white/70 sm:text-sm">
              Buy a single-use Plus, Pro, or VIP code for yourself or a friend via Venmo — no
              auto-renew.
            </p>
          </div>
          <Link
            to="/redeem"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-black px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-white" />
            Redeem a Code
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {SUBSCRIPTION_GIFT_CARDS.map((card) => (
            <div
              key={card.id}
              className="flex flex-col overflow-hidden rounded-3xl border border-white/20 bg-black shadow-sm"
            >
              <button
                type="button"
                onClick={() => openSubCheckout(card, 1)}
                className={`bg-gradient-to-br ${card.face} p-4 text-left text-white`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/80">
                      Gift Card Code
                    </span>
                    <p className="mt-0.5 font-display text-xl font-extrabold leading-tight">
                      {card.name}
                    </p>
                  </div>
                  <span className="text-3xl" aria-hidden>
                    {card.emoji}
                  </span>
                </div>
                <p className="mt-2 line-clamp-2 text-xs text-white/85">{card.tagline}</p>
                <p className="mt-3 text-xs font-bold text-white/95">
                  From ${card.monthlyPriceUsd} / month · $0 fees
                </p>
              </button>

              <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                <ul className="space-y-1 text-xs text-white/75">
                  {card.perks.slice(0, 2).map((perk) => (
                    <li key={perk} className="flex items-start gap-1.5">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-white" />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>

                <div className="grid grid-cols-3 gap-1.5">
                  {SUBSCRIPTION_GIFT_MONTHS.map((m) => {
                    const cents = subscriptionGiftPriceCents(card.planId, m) ?? 0;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => openSubCheckout(card, m)}
                        className="rounded-xl border border-white/20 bg-black px-1.5 py-2 text-center text-white"
                      >
                        <span className="block text-[10px] font-semibold text-white/70">
                          {m} mo
                        </span>
                        <span className="block font-display text-sm font-extrabold text-white">
                          {formatUsd(cents)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Featured Real Visa Prepaid Gift Cards */}
      {visaCard && (
        <section aria-labelledby="visa-gift-cards-heading" className="space-y-4">
          <div className="overflow-hidden rounded-3xl border border-indigo-400/30 bg-gradient-to-br from-[#0f1c4d] via-[#1a3a8f] to-[#0a1026] p-5 text-white shadow-xl sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-blue-200">
                  <CreditCard className="h-3.5 w-3.5" />
                  Official Virtual Prepaid
                </div>
                <h3 id="visa-gift-cards-heading" className="font-display text-2xl font-bold sm:text-3xl">
                  Real Visa Gift Cards
                </h3>
                <p className="max-w-lg text-sm text-blue-100/80">
                  Real prepaid Visa cards you can spend online or add to your digital wallet
                  anywhere Visa is accepted. $0 service fee — saved to your account once approved.
                </p>
              </div>
              <div className="flex flex-col items-end">
                <span className="font-display text-3xl font-black italic tracking-tight text-white">
                  VISA
                </span>
                <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-blue-200/80">
                  Prepaid
                </span>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {visaCard.amounts.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => openCheckout(visaCard, amount)}
                  className="flex flex-col items-start justify-between rounded-2xl border border-white/25 bg-black/50 p-3.5 text-left text-white"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200">
                      VISA
                    </span>
                    <span className="h-3 w-4 rounded-sm bg-amber-300/80" aria-hidden />
                  </div>
                  <div className="mt-4">
                    <span className="block font-display text-2xl font-extrabold leading-none text-white">
                      ${amount}
                    </span>
                    <span className="mt-1 block text-[11px] text-white/80">
                      Buy now
                    </span>
                  </div>
                </button>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3 text-xs text-blue-100/75">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-300" />
                Issued via Tremendous Virtual Visa · No fake codes
              </span>
              <button
                type="button"
                onClick={() => openCheckout(visaCard, 25)}
                className="rounded-lg border border-white bg-black px-3.5 py-1.5 text-xs font-bold text-white"
              >
                Buy Visa Gift Card
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Buyer's real gift card order history */}
      {handle && orders.length > 0 && (
        <section aria-labelledby="my-gift-cards-heading" className="space-y-3">
          <h3 id="my-gift-cards-heading" className="font-display text-lg text-white">
            My Gift Cards
          </h3>
          <div className="space-y-2.5">
            {orders.map((order) => {
              const revealed = revealedIds.has(order.id);
              const statusLabel =
                order.status === "delivered"
                  ? "Approved · Delivered"
                  : order.status === "failed"
                    ? PAYMENT_NOT_FOUND_MESSAGE
                    : WAITING_FOR_APPROVAL_MESSAGE;
              const statusColor =
                order.status === "delivered"
                  ? "text-emerald-400"
                  : order.status === "failed"
                    ? "text-red-400"
                    : "text-amber-300";
              return (
                <div
                  key={order.id}
                  className="rounded-2xl border border-white/20 bg-black p-4 text-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-white">
                        {order.card_name} · {formatUsd(order.amount_cents)}
                      </p>
                      <p className="text-xs text-white/65">
                        Sent to {order.recipient_email}
                      </p>
                    </div>
                    <span className={`text-xs font-bold ${statusColor}`}>{statusLabel}</span>
                  </div>
                  {order.code && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-black px-3 py-2">
                      <code className="flex-1 break-all font-mono text-sm font-semibold text-white">
                        {revealed ? order.code : maskCode(order.code)}
                      </code>
                      <button
                        type="button"
                        onClick={() => toggleReveal(order.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/25 bg-black px-2 py-1 text-xs font-semibold text-white"
                      >
                        {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {revealed ? "Hide" : "Reveal"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyOrderCode(order)}
                        className="inline-flex items-center gap-1 rounded-md border border-white/25 bg-black px-2 py-1 text-xs font-semibold text-white"
                      >
                        {copiedId === order.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        Copy
                      </button>
                      {isCoolerupSubGiftOrder(order.card_id) && (
                        <button
                          type="button"
                          disabled={redeemingOrderId === order.id}
                          onClick={() => void redeemPurchasedCode(order)}
                          className="inline-flex items-center gap-1 rounded-md border border-white bg-black px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
                        >
                          {redeemingOrderId === order.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          Redeem
                        </button>
                      )}
                    </div>
                  )}
                  {order.redemption_url &&
                    (isCoolerupSubGiftOrder(order.card_id) ? (
                      <Link
                        to="/redeem"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-white underline"
                      >
                        Open Coolerup Redeem Page
                      </Link>
                    ) : (
                      <a
                        href={order.redemption_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-white underline"
                      >
                        Open Visa / Gift Card Redemption Link <ExternalLink className="h-3 w-3" />
                      </a>
                    ))}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Full real gift card catalogue */}
      <section aria-labelledby="all-gift-cards-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="all-gift-cards-heading" className="font-display text-lg text-white">
            All Gift Cards
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {GIFT_CARD_TAGS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTag(t.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  tag === t.id
                    ? "border-white bg-black text-white"
                    : "border-white/20 bg-black text-white/70"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {filteredGiftCards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => openCheckout(card)}
              className="flex flex-col overflow-hidden rounded-2xl border border-white/20 bg-black text-left text-white"
            >
              <div className={`bg-gradient-to-br ${card.face} p-4 text-white`}>
                <div className="flex items-center justify-between">
                  <span className="text-2xl">{card.emoji}</span>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-white/85">
                    From ${card.amounts[0]}
                  </span>
                </div>
                <p className="mt-4 font-display text-lg font-bold leading-tight">{card.name}</p>
              </div>
              <div className="flex flex-1 flex-col justify-between p-3">
                <p className="line-clamp-2 text-xs text-white/70">{card.blurb}</p>
                <p className="mt-2 text-xs font-bold text-white">
                  ${card.amounts[0]} – ${card.amounts[card.amounts.length - 1]}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Profile unlocks */}
      <div className="space-y-6 border-t border-white/15 pt-6">
        <div>
          <h3 className="font-display text-xl text-white">Profile Unlocks</h3>
          <p className="text-xs text-white/70">
            Unlock tops, name styles and animals by posting (or unlock all tops and names with Pro
            or VIP), then equip them on your profile.
          </p>
        </div>
        {section("top", "Tops")}
        {section("name", "Name shop")}
        {section("animal", "Animals (unlock one every 10 videos)")}
      </div>

      <GiftCardSheet
        card={selectedCard}
        initialAmount={selectedAmount}
        handle={handle}
        userId={userId}
        onClose={() => {
          setSelectedCard(null);
          setSelectedAmount(null);
        }}
        onPurchased={(newOrder) => {
          setOrders((prev) => [newOrder, ...prev.filter((o) => o.id !== newOrder.id)]);
        }}
        {...(onSignIn ? { onSignIn } : {})}
      />

      <SubscriptionGiftCardSheet
        card={selectedSubCard}
        initialMonths={selectedSubMonths}
        completedOrder={completedSubOrder}
        handle={handle}
        userId={userId}
        onClose={() => {
          setSelectedSubCard(null);
          setSelectedSubMonths(null);
          setCompletedSubOrder(null);
        }}
        onPurchased={(newOrder) => {
          setOrders((prev) => [newOrder, ...prev.filter((o) => o.id !== newOrder.id)]);
          setRevealedIds((prev) => new Set(prev).add(newOrder.id));
        }}
        {...(onSignIn ? { onSignIn } : {})}
      />
    </div>
  );
}
