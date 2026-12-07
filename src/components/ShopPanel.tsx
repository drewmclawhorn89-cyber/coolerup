import { useEffect, useState } from "react";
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
  subscriptionGiftCardById,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import { confirmGiftCardCheckout, purchaseGiftCard } from "@/lib/giftcards.functions";
import {
  confirmSubscriptionGiftCheckout,
  purchaseSubscriptionGiftWithGooglePay,
} from "@/lib/subscriptionGiftCards.functions";
import { redeemCode } from "@/lib/codes";
import { GiftCardSheet } from "@/components/GiftCardSheet";
import { SubscriptionGiftCardSheet } from "@/components/SubscriptionGiftCardSheet";
import { supabase } from "@/integrations/supabase/client";

export function ShopPanel({
  handle,
  posts,
  onSignIn,
}: {
  handle: string | null;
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
  const [confirmingSubGift, setConfirmingSubGift] = useState(false);
  const [redeemingOrderId, setRedeemingOrderId] = useState<string | null>(null);
  const [tag, setTag] = useState<GiftCardTag>("all");
  const [orders, setOrders] = useState<GiftCardOrder[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!handle) {
      setOrders([]);
      return;
    }
    let alive = true;
    supabase
      .from("gift_card_orders")
      .select("id, card_id, card_name, amount_cents, recipient_email, status, code, redemption_url, created_at")
      .order("created_at", { ascending: false })
      .limit(12)
      .then(({ data }) => {
        if (!alive || !data) return;
        setOrders(data as unknown as GiftCardOrder[]);
      });
    return () => {
      alive = false;
    };
  }, [handle]);

  // Confirm gift card purchases returning from Stripe Checkout (Coolerup codes + Visa/retailer cards).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const subSessionId = params.get("sub_gift_session");
    const subCanceled = params.get("sub_gift_canceled");
    const giftSessionId = params.get("gift_session");
    const giftCanceled = params.get("gift_canceled");

    if (subCanceled || giftCanceled) {
      params.delete("sub_gift_canceled");
      params.delete("gift_canceled");
      const next = params.toString();
      window.history.replaceState({}, "", next ? `${window.location.pathname}?${next}` : window.location.pathname);
      toast.info("Gift card checkout canceled");
      return;
    }

    if (subSessionId && handle) {
      let alive = true;
      setConfirmingSubGift(true);
      confirmSubscriptionGiftCheckout({ data: { sessionId: subSessionId } })
        .then((res) => {
          if (!alive) return;
          params.delete("sub_gift_session");
          const next = params.toString();
          window.history.replaceState({}, "", next ? `${window.location.pathname}?${next}` : window.location.pathname);

          if (!res.ok) {
            toast.error(res.message);
            return;
          }
          if (res.status === "pending") {
            toast.info("Payment is still confirming. Refresh in a moment to view your code.");
            return;
          }
          const order = res.order;
          setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
          setRevealedIds((prev) => new Set(prev).add(order.id));
          setSelectedSubCard(subscriptionGiftCardById(order.card_id) ?? null);
          setCompletedSubOrder(order);
          toast.success("Your Coolerup subscription code is ready!");
        })
        .catch((err) => {
          if (!alive) return;
          toast.error(err instanceof Error ? err.message : "Could not confirm your gift card purchase.");
        })
        .finally(() => {
          if (alive) setConfirmingSubGift(false);
        });

      return () => {
        alive = false;
      };
    }

    if (giftSessionId && handle) {
      let alive = true;
      setConfirmingSubGift(true);
      confirmGiftCardCheckout({ data: { sessionId: giftSessionId } })
        .then((res) => {
          if (!alive) return;
          params.delete("gift_session");
          const next = params.toString();
          window.history.replaceState({}, "", next ? `${window.location.pathname}?${next}` : window.location.pathname);

          if (!res.ok) {
            toast.error(res.message);
            return;
          }
          const order = res.order;
          setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
          setRevealedIds((prev) => new Set(prev).add(order.id));
          toast.success(
            res.delivered
              ? `${order.card_name} gift card is ready!`
              : `${order.card_name} payment confirmed — delivery is on the way.`,
          );
        })
        .catch((err) => {
          if (!alive) return;
          toast.error(err instanceof Error ? err.message : "Could not confirm your gift card purchase.");
        })
        .finally(() => {
          if (alive) setConfirmingSubGift(false);
        });

      return () => {
        alive = false;
      };
    }

    const coolerupPay = params.get("coolerup_pay");
    const returnedPaymentIntent = params.get("payment_intent");
    const redirectStatus = params.get("redirect_status");

    if (
      (coolerupPay === "gift_card" || coolerupPay === "sub_gift") &&
      returnedPaymentIntent &&
      handle
    ) {
      const cleanupAltParams = () => {
        for (const key of [
          "coolerup_pay",
          "coolerup_pay_method",
          "card_id",
          "amount",
          "plan_id",
          "months",
          "email",
          "payment_intent",
          "payment_intent_client_secret",
          "redirect_status",
        ]) {
          params.delete(key);
        }
        const next = params.toString();
        window.history.replaceState(
          {},
          "",
          next ? `${window.location.pathname}?${next}` : window.location.pathname,
        );
      };

      if (redirectStatus === "failed" || redirectStatus === "canceled") {
        cleanupAltParams();
        toast.info("Gift card payment was canceled or did not complete.");
        return;
      }

      if (coolerupPay === "gift_card") {
        const cardId = params.get("card_id");
        const amount = Number(params.get("amount"));
        const recipientEmail = params.get("email") ?? "";
        if (!cardId || !Number.isFinite(amount) || !recipientEmail) {
          cleanupAltParams();
          return;
        }
        let alive = true;
        setConfirmingSubGift(true);
        purchaseGiftCard({
          data: {
            cardId,
            amount,
            recipientEmail,
            paymentIntentId: returnedPaymentIntent,
          },
        })
          .then((res) => {
            if (!alive) return;
            cleanupAltParams();
            if (!res.ok) {
              toast.error(res.message);
              return;
            }
            const order = res.order;
            setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
            setRevealedIds((prev) => new Set(prev).add(order.id));
            toast.success(
              res.delivered
                ? `${order.card_name} gift card is ready!`
                : `${order.card_name} payment confirmed — delivery is on the way.`,
            );
          })
          .catch((err) => {
            if (!alive) return;
            toast.error(err instanceof Error ? err.message : "Could not confirm your gift card purchase.");
          })
          .finally(() => {
            if (alive) setConfirmingSubGift(false);
          });

        return () => {
          alive = false;
        };
      }

      if (coolerupPay === "sub_gift") {
        const planId = params.get("plan_id");
        const months = Number(params.get("months"));
        const recipientEmail = params.get("email") ?? "";
        if (
          (planId !== "plus" && planId !== "pro" && planId !== "vip") ||
          (months !== 1 && months !== 3 && months !== 12) ||
          !recipientEmail
        ) {
          cleanupAltParams();
          return;
        }
        let alive = true;
        setConfirmingSubGift(true);
        purchaseSubscriptionGiftWithGooglePay({
          data: {
            planId,
            months,
            recipientEmail,
            paymentIntentId: returnedPaymentIntent,
          },
        })
          .then((res) => {
            if (!alive) return;
            cleanupAltParams();
            if (!res.ok) {
              toast.error(res.message);
              return;
            }
            const order = res.order;
            setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
            setRevealedIds((prev) => new Set(prev).add(order.id));
            setSelectedSubCard(subscriptionGiftCardById(order.card_id) ?? null);
            setCompletedSubOrder(order);
            toast.success("Your Coolerup subscription code is ready!");
          })
          .catch((err) => {
            if (!alive) return;
            toast.error(err instanceof Error ? err.message : "Could not confirm your gift card purchase.");
          })
          .finally(() => {
            if (alive) setConfirmingSubGift(false);
          });

        return () => {
          alive = false;
        };
      }
    }

    return undefined;
  }, [handle]);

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
      <h3 className="mb-2 font-display text-lg">{title}</h3>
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
              className={`flex flex-col items-center gap-1 rounded-2xl border p-4 text-center ${
                on ? "border-primary bg-primary/10" : "bg-card"
              } ${locked ? "opacity-60" : ""}`}
            >
              <span className="text-4xl">{item.emoji}</span>
              <span className={`font-bold ${kind === "name" ? item.className : ""}`}>
                {item.label}
              </span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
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
    <div className="mx-auto w-full max-w-4xl space-y-8 p-4 pb-28 md:p-10">
      <div>
        <h2 className="font-display text-2xl md:text-3xl">Shop</h2>
        <p className="text-sm text-muted-foreground">
          Buy Coolerup subscription gift cards, real Visa Prepaid gift cards, and retailer gift
          cards — or equip profile unlocks from your {posts} video{posts === 1 ? "" : "s"}.
        </p>
      </div>

      {confirmingSubGift && (
        <div className="flex items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span className="font-medium">
            Confirming your payment and generating your Coolerup subscription code…
          </span>
        </div>
      )}

      {/* Coolerup Subscription Gift Cards */}
      <section aria-labelledby="coolerup-sub-gift-cards-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-primary">
              <Ticket className="h-3.5 w-3.5" />
              Coolerup Subscription Codes
            </div>
            <h3
              id="coolerup-sub-gift-cards-heading"
              className="mt-0.5 font-display text-xl font-bold sm:text-2xl"
            >
              Coolerup Subscription Gift Cards
            </h3>
            <p className="text-xs text-muted-foreground sm:text-sm">
              Buy a single-use Plus, Pro, or VIP code for yourself or a friend. Instant code after
              payment — no auto-renew.
            </p>
          </div>
          <Link
            to="/redeem"
            className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-primary/60 hover:text-primary"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Redeem a Code
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {SUBSCRIPTION_GIFT_CARDS.map((card) => (
            <div
              key={card.id}
              className={`flex flex-col overflow-hidden rounded-3xl border bg-card shadow-sm transition hover:border-primary/60 ${card.borderClass}`}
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
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {card.perks.slice(0, 2).map((perk) => (
                    <li key={perk} className="flex items-start gap-1.5">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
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
                        className="rounded-xl border bg-secondary/50 px-1.5 py-2 text-center transition hover:border-primary hover:bg-primary/10"
                      >
                        <span className="block text-[10px] font-semibold text-muted-foreground">
                          {m} mo
                        </span>
                        <span className="block font-display text-sm font-extrabold text-foreground">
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
                  anywhere Visa is accepted. $0 service fee — emailed directly after checkout.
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
                  className="group flex flex-col items-start justify-between rounded-2xl border border-white/20 bg-white/10 p-3.5 text-left transition hover:border-white/50 hover:bg-white/20"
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
                    <span className="mt-1 block text-[11px] text-blue-100/80 group-hover:text-white">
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
                className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-blue-50"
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
          <h3 id="my-gift-cards-heading" className="font-display text-lg">
            My Gift Cards
          </h3>
          <div className="space-y-2.5">
            {orders.map((order) => {
              const revealed = revealedIds.has(order.id);
              const statusLabel =
                order.status === "delivered"
                  ? "Delivered"
                  : order.status === "failed"
                    ? "Failed"
                    : "Pending";
              const statusColor =
                order.status === "delivered"
                  ? "text-emerald-400"
                  : order.status === "failed"
                    ? "text-red-400"
                    : "text-amber-300";
              return (
                <div
                  key={order.id}
                  className="rounded-2xl border bg-card p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold">
                        {order.card_name} · {formatUsd(order.amount_cents)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Sent to {order.recipient_email}
                      </p>
                    </div>
                    <span className={`text-xs font-bold ${statusColor}`}>{statusLabel}</span>
                  </div>
                  {order.code && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-secondary px-3 py-2">
                      <code className="flex-1 break-all font-mono text-sm font-semibold">
                        {revealed ? order.code : maskCode(order.code)}
                      </code>
                      <button
                        type="button"
                        onClick={() => toggleReveal(order.id)}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold"
                      >
                        {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {revealed ? "Hide" : "Reveal"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyOrderCode(order)}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-semibold"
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
                          className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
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
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary underline"
                      >
                        Open Coolerup Redeem Page
                      </Link>
                    ) : (
                      <a
                        href={order.redemption_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary underline"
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
          <h3 id="all-gift-cards-heading" className="font-display text-lg">
            All Gift Cards
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {GIFT_CARD_TAGS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTag(t.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  tag === t.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground hover:text-foreground"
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
              className="group flex flex-col overflow-hidden rounded-2xl border bg-card text-left transition hover:border-primary/60"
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
                <p className="line-clamp-2 text-xs text-muted-foreground">{card.blurb}</p>
                <p className="mt-2 text-xs font-bold text-primary">
                  ${card.amounts[0]} – ${card.amounts[card.amounts.length - 1]}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Profile unlocks */}
      <div className="space-y-6 border-t pt-6">
        <div>
          <h3 className="font-display text-xl">Profile Unlocks</h3>
          <p className="text-xs text-muted-foreground">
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
