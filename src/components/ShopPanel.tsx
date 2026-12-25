import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, Copy, Eye, EyeOff, Gift, Loader2, Lock, Sparkles, Ticket } from "lucide-react";
import { toast } from "sonner";
import { SHOP_ITEMS, equip, useEquipped, type ShopItem } from "@/lib/shop";
import { useExclusiveShopUnlocked } from "@/lib/subscriptions";
import {
  FREE_MILESTONE_GIFT_CARDS,
  GIFT_CARD_TAGS,
  claimFreeMilestoneGiftCard,
  evaluateGiftCardMilestone,
  formatUsd,
  getClaimedFreeMilestoneGiftCards,
  maskCode,
  type ClaimedFreeMilestoneGiftCard,
  type CreatorGiftCardStats,
  type FreeMilestoneGiftCard,
  type GiftCardOrder,
  type GiftCardTag,
} from "@/lib/giftcards";
import { emptyCreatorGiftCardStats, fetchCreatorGiftCardStats } from "@/lib/giftcardStats";
import { claimFreeMilestoneGiftCardServer } from "@/lib/giftcards.functions";
import {
  SUBSCRIPTION_GIFT_CARDS,
  SUBSCRIPTION_GIFT_MONTHS,
  isCoolerupSubGiftOrder,
  subscriptionGiftPriceCents,
  type SubscriptionGiftCard,
  type SubscriptionGiftMonths,
} from "@/lib/subscriptionGiftCards";
import { redeemCode } from "@/lib/codes";
import { SubscriptionGiftCardSheet } from "@/components/SubscriptionGiftCardSheet";
import { supabase } from "@/integrations/supabase/client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type GiftCardFilter = GiftCardTag | "unlocked";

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

  const [selectedSubCard, setSelectedSubCard] = useState<SubscriptionGiftCard | null>(null);
  const [selectedSubMonths, setSelectedSubMonths] = useState<SubscriptionGiftMonths | null>(null);
  const [completedSubOrder, setCompletedSubOrder] = useState<GiftCardOrder | null>(null);
  const [redeemingOrderId, setRedeemingOrderId] = useState<string | null>(null);
  const [orders, setOrders] = useState<GiftCardOrder[]>([]);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [creatorStats, setCreatorStats] = useState<CreatorGiftCardStats>(() =>
    emptyCreatorGiftCardStats(posts),
  );
  const [statsLoading, setStatsLoading] = useState(Boolean(handle || userId));
  const [giftFilter, setGiftFilter] = useState<GiftCardFilter>("all");
  const [claimedRewards, setClaimedRewards] = useState<ClaimedFreeMilestoneGiftCard[]>(() =>
    getClaimedFreeMilestoneGiftCards(handle),
  );
  const [claimingCardId, setClaimingCardId] = useState<string | null>(null);

  useEffect(() => {
    setClaimedRewards(getClaimedFreeMilestoneGiftCards(handle));
  }, [handle]);

  useEffect(() => {
    let alive = true;
    if (!handle && !userId) {
      setCreatorStats(emptyCreatorGiftCardStats(posts));
      setStatsLoading(false);
      return;
    }
    setStatsLoading(true);
    void fetchCreatorGiftCardStats(userId, handle, posts)
      .then((next) => {
        if (!alive) return;
        setCreatorStats(next);
      })
      .finally(() => {
        if (alive) setStatsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [handle, userId, posts]);

  const fetchOrders = useCallback(async () => {
    if (!handle) {
      setOrders([]);
      return;
    }
    const { data } = await supabase
      .from("gift_card_orders")
      .select(
        "id, card_id, card_name, amount_cents, recipient_email, status, code, redemption_url, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(12);
    if (data) {
      const list = (data as unknown as GiftCardOrder[]).filter((o) =>
        isCoolerupSubGiftOrder(o.card_id),
      );
      setOrders(list);
    }
  }, [handle]);

  useEffect(() => {
    void fetchOrders();
    if (!handle) return;

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (userId && UUID_RE.test(userId) && typeof supabase.channel === "function") {
      try {
        channel = supabase
          .channel(`shop-gift-orders:${userId}`)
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
      if (channel && typeof supabase.removeChannel === "function") {
        void supabase.removeChannel(channel);
      }
    };
  }, [handle, userId, fetchOrders]);

  const hasPendingOrders = orders.some((o) => o.status === "pending");

  useEffect(() => {
    if (!handle || !hasPendingOrders) return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetchOrders();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [handle, hasPendingOrders, fetchOrders]);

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

  const copyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      toast.success("Gift card code copied");
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
    } catch {
      toast.error("Couldn't copy code");
    }
  };

  const copyOrderCode = async (order: GiftCardOrder) => {
    if (!order.code) return;
    await copyCode(order.id, order.code);
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleClaimMilestoneCard = async (card: FreeMilestoneGiftCard) => {
    if (!handle) {
      toast.error("Sign in to unlock and claim free gift cards");
      onSignIn?.();
      return;
    }

    const evaluation = evaluateGiftCardMilestone(card, creatorStats);
    if (!evaluation.unlocked) {
      const missing = evaluation.checks.find((c) => !c.met);
      toast.error(
        missing
          ? `Need ${(missing.required - missing.current).toLocaleString()} more ${missing.label} to unlock ${card.name}.`
          : `Keep growing your creator stats to unlock ${card.name}.`,
      );
      return;
    }

    setClaimingCardId(card.id);
    try {
      let issuedCode: string | undefined;
      let verifiedStats = creatorStats;

      if (userId && UUID_RE.test(userId)) {
        try {
          const res = await claimFreeMilestoneGiftCardServer({ data: { cardId: card.id } });
          if (res.stats) {
            verifiedStats = res.stats;
            setCreatorStats(res.stats);
          }
          if (!res.ok) {
            toast.error(res.message);
            return;
          }
          issuedCode = res.code;
        } catch {
          // Offline / test runtime fallback — milestone check runs again below
        }
      }

      const claimed = claimFreeMilestoneGiftCard(handle, card.id, verifiedStats, issuedCode);
      setClaimedRewards(getClaimedFreeMilestoneGiftCards(handle));
      setRevealedIds((prev) => new Set(prev).add(card.id));
      toast.success(`Claimed your free $${claimed.valueUsd} ${claimed.cardName} gift card!`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not claim gift card");
    } finally {
      setClaimingCardId(null);
    }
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

  const unlockedFreeCount = FREE_MILESTONE_GIFT_CARDS.filter(
    (card) => evaluateGiftCardMilestone(card, creatorStats).unlocked,
  ).length;

  const filteredMilestoneCards = FREE_MILESTONE_GIFT_CARDS.filter((card) => {
    if (giftFilter === "all") return true;
    if (giftFilter === "unlocked") {
      return evaluateGiftCardMilestone(card, creatorStats).unlocked;
    }
    return card.tags.includes(giftFilter);
  });

  const claimedByCardId = new Map(claimedRewards.map((c) => [c.cardId, c]));

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 bg-black p-4 pb-28 text-white md:p-10">
      <div>
        <h2 className="font-display text-2xl text-white md:text-3xl">Shop</h2>
        <p className="text-sm text-white/70">
          Unlock free gift cards with followers, likes, posts &amp; views, buy Coolerup subscription
          gift cards, or equip profile unlocks from your {posts} video{posts === 1 ? "" : "s"}.
        </p>
        <a
          href="/?feed=marketplace"
          className="mt-3 flex items-center justify-between rounded-xl border border-white/20 bg-white/5 px-4 py-3"
        >
          <span>
            <span className="block font-semibold text-white">Sell your own items</span>
            <span className="block text-xs text-white/60">
              Create a listing with photos, price, category, and location
            </span>
          </span>
          <span aria-hidden="true" className="text-xl text-white">
            &rarr;
          </span>
        </a>
      </div>

      {/* Free Milestone Gift Cards */}
      <section aria-labelledby="free-milestone-gift-cards-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-emerald-400">
              <Gift className="h-3.5 w-3.5" />
              $0 Free Rewards · {FREE_MILESTONE_GIFT_CARDS.length} Gift Cards
            </div>
            <h3
              id="free-milestone-gift-cards-heading"
              className="mt-0.5 font-display text-xl font-bold text-white sm:text-2xl"
            >
              Free Gift Cards
            </h3>
            <p className="text-xs text-white/70 sm:text-sm">
              Every gift card here is $0 (free). Reach follower, like, post, view, or comment
              milestones to unlock and claim yours.
            </p>
          </div>
          <span className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-1.5 text-xs font-bold tabular-nums text-emerald-300">
            {unlockedFreeCount} / {FREE_MILESTONE_GIFT_CARDS.length} unlocked
          </span>
        </div>

        {/* Live Creator Milestone Stats */}
        <div
          aria-label="Your creator milestone stats"
          className="grid grid-cols-2 gap-2 rounded-2xl border border-white/15 bg-black p-3 sm:grid-cols-5"
        >
          {(
            [
              ["Followers", creatorStats.followers],
              ["Likes", creatorStats.likes],
              ["Posts", creatorStats.posts],
              ["Views", creatorStats.views],
              ["Comments", creatorStats.comments],
            ] as const
          ).map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
            >
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/60">
                {label}
              </span>
              <span className="mt-0.5 block font-display text-base font-extrabold tabular-nums text-white">
                {statsLoading ? "…" : value.toLocaleString()}
              </span>
            </div>
          ))}
        </div>

        {/* Filter Buttons */}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter free gift cards">
          <button
            type="button"
            onClick={() => setGiftFilter("all")}
            className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              giftFilter === "all"
                ? "border-white bg-white text-black"
                : "border-white/20 bg-black text-white/80 hover:border-white/40"
            }`}
          >
            All ({FREE_MILESTONE_GIFT_CARDS.length})
          </button>
          <button
            type="button"
            onClick={() => setGiftFilter("unlocked")}
            className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
              giftFilter === "unlocked"
                ? "border-emerald-400 bg-emerald-400 text-black"
                : "border-white/20 bg-black text-white/80 hover:border-white/40"
            }`}
          >
            Unlocked ({unlockedFreeCount})
          </button>
          {GIFT_CARD_TAGS.filter((tag) => tag.id !== "all").map((tag) => (
            <button
              key={tag.id}
              type="button"
              onClick={() => setGiftFilter(tag.id)}
              className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                giftFilter === tag.id
                  ? "border-white bg-white text-black"
                  : "border-white/20 bg-black text-white/80 hover:border-white/40"
              }`}
            >
              {tag.label}
            </button>
          ))}
        </div>

        {filteredMilestoneCards.length === 0 ? (
          <div className="rounded-2xl border border-white/15 bg-black p-6 text-center text-sm text-white/70">
            No gift cards unlocked in this filter yet — keep posting and growing your followers and
            likes to unlock free rewards!
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredMilestoneCards.map((card) => {
              const evaluation = evaluateGiftCardMilestone(card, creatorStats);
              const claimed = claimedByCardId.get(card.id);
              const revealed = revealedIds.has(card.id);
              const busy = claimingCardId === card.id;

              return (
                <article
                  key={card.id}
                  data-testid={`free-gift-card-${card.id}`}
                  className={`flex flex-col overflow-hidden rounded-3xl border bg-black shadow-sm ${
                    claimed
                      ? "border-emerald-400/60"
                      : evaluation.unlocked
                        ? "border-white/60"
                        : "border-white/20"
                  }`}
                >
                  <div className={`bg-gradient-to-br ${card.face} p-4 text-white`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-md bg-black/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                          Free · $0
                        </span>
                        <p className="mt-1 font-display text-lg font-extrabold leading-tight">
                          {card.name}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-2xl" aria-hidden>
                          {card.emoji}
                        </span>
                        <span className="mt-0.5 block text-xs font-extrabold tabular-nums text-white/95">
                          ${card.valueUsd} Value
                        </span>
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs text-white/85">{card.blurb}</p>
                  </div>

                  <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-white/70">Unlock progress</span>
                        <span className="tabular-nums text-white">{evaluation.progressPct}%</span>
                      </div>
                      <div
                        className="h-2 w-full overflow-hidden rounded-full bg-white/10"
                        role="progressbar"
                        aria-valuenow={evaluation.progressPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`${card.name} unlock progress`}
                      >
                        <div
                          className={`h-full transition-all ${
                            evaluation.unlocked ? "bg-emerald-400" : "bg-white"
                          }`}
                          style={{ width: `${evaluation.progressPct}%` }}
                        />
                      </div>

                      <ul className="space-y-1 pt-1 text-xs">
                        {evaluation.checks.map((check) => (
                          <li
                            key={check.metric}
                            className={`flex items-center justify-between gap-2 ${
                              check.met ? "text-emerald-300" : "text-white/75"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 capitalize">
                              {check.met ? (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                              ) : (
                                <Lock className="h-3 w-3 shrink-0 text-white/50" />
                              )}
                              {check.label}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums">
                              {check.current.toLocaleString()} / {check.required.toLocaleString()}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {claimed ? (
                      <div className="space-y-2 rounded-2xl border border-emerald-500/35 bg-emerald-950/20 p-2.5">
                        <div className="flex items-center justify-between text-[11px] font-bold text-emerald-300">
                          <span className="flex items-center gap-1">
                            <Check className="h-3.5 w-3.5" />
                            Claimed Free ($0)
                          </span>
                          <span>${card.valueUsd}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/15 bg-black px-2.5 py-1.5">
                          <code className="flex-1 break-all font-mono text-xs font-semibold text-white">
                            {revealed ? claimed.code : maskCode(claimed.code)}
                          </code>
                          <button
                            type="button"
                            onClick={() => toggleReveal(card.id)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-white/25 bg-black px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            {revealed ? (
                              <EyeOff className="h-3 w-3" />
                            ) : (
                              <Eye className="h-3 w-3" />
                            )}
                            {revealed ? "Hide" : "Reveal"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyCode(card.id, claimed.code)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-white/25 bg-black px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            {copiedId === card.id ? (
                              <Check className="h-3 w-3" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Copy
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleClaimMilestoneCard(card)}
                        className={`flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:opacity-50 ${
                          evaluation.unlocked
                            ? "bg-emerald-400 text-black hover:bg-emerald-300"
                            : "border border-white/20 bg-black text-white/70 hover:border-white/40"
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : evaluation.unlocked ? (
                          <Gift className="h-3.5 w-3.5" />
                        ) : (
                          <Lock className="h-3.5 w-3.5" />
                        )}
                        {evaluation.unlocked
                          ? `Claim Free $${card.valueUsd} Card ($0)`
                          : "Locked · Reach milestones"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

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
              Buy a single-use Plus, Pro, or VIP code for yourself or a friend by card — no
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

      {/* Buyer's Coolerup gift card order history */}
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
                  className="rounded-2xl border border-white/20 bg-black p-4 text-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-white">
                        {order.card_name} · {formatUsd(order.amount_cents)}
                      </p>
                      <p className="text-xs text-white/65">Sent to {order.recipient_email}</p>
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
                        {revealed ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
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
                  {order.redemption_url && (
                    <Link
                      to="/redeem"
                      className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-white underline"
                    >
                      Open Coolerup Redeem Page
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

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
