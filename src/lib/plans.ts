/**
 * Plan catalogue.
 *
 * Kept free of React and browser APIs so the server can import it too — the
 * server must never trust a price sent by the client when charging a card.
 */

export type Plan = {
  id: string;
  label: string;
  emoji: string;
  /** price in USD per month */
  price: number;
  perks: string[];
  /**
   * Whether the plan unlocks offline *video* downloads.
   *
   * Offline video downloads are included on every paid tier (Plus, Pro and
   * VIP); only free accounts see a locked toggle with an upgrade prompt.
   * Offline *music* has its own allowance — see `musicOffline`. Never
   * write the price into a comment — it goes stale.
   */
  offline: boolean;
  /**
   * Whether the plan unlocks offline *music* downloads.
   *
   * Music is included from Plus upwards, separate from video slots.
   */
  musicOffline: boolean;
  /**
   * Whether the plan unlocks background play.
   *
   * Background play is a VIP-only perk (plus the lifetime "all access" grant).
   * Plus and Pro keep offline *video* downloads but cannot keep audio running
   * once the app is hidden.
   */
  backgroundPlay: boolean;
  /**
   * Whether the plan unlocks voice calls with Coolerup AI.
   *
   * Calling is a VIP-only perk (plus the lifetime "all access" grant). Plus
   * and Pro keep their monthly text-message allowance but cannot call.
   */
  aiCall: boolean;
  /**
   * Whether the plan unlocks the Marketplace tab.
   *
   * The Marketplace is a Plus perk and every tier above it inherits it, so
   * browsing, buying and listing items needs a live Plus (or higher) plan,
   * a redeemed code, or a running trial. Free accounts see an upsell.
   */
  marketplace: boolean;
};

export const PLANS: Plan[] = [
  {
    id: "plus",
    label: "Plus",
    emoji: "\u2b50",
    price: 0.99,
    perks: [
      "Plus badge on your profile",
      "Marketplace — buy and sell with other members",
      "100 Coolerup AI text messages per month · resets on the 1st at midnight UTC",
      "Save up to 20 videos offline on this device",
      "Save up to 20 songs offline on this device",
    ],
    offline: true,
    musicOffline: true,
    backgroundPlay: false,
    aiCall: false,
    marketplace: true,
  },
  {
    id: "pro",
    label: "Pro",
    emoji: "\ud83d\ude80",
    price: 0.99,
    perks: [
      "Pro badge on your profile",
      "Marketplace \u2014 buy and sell with other members",
      "200 Coolerup AI text messages per month · resets on the 1st at midnight UTC",
      "Ad-free feed and Videos-tab viewing",
      "Save up to 50 videos offline on this device",
      "Save up to 50 songs offline on this device",
      "Exclusive profile tops and names",
    ],
    offline: true,
    musicOffline: true,
    backgroundPlay: false,
    aiCall: false,
    marketplace: true,
  },
  {
    id: "vip",
    label: "VIP",
    emoji: "\ud83d\udc51",
    price: 0.99,
    perks: [
      "VIP badge on your profile",
      "Marketplace \u2014 buy and sell with other members",
      "300 Coolerup AI text messages per month · resets on the 1st at midnight UTC",
      "Ad-free feed and Videos-tab viewing",
      "Offline video downloads · no video-count limit",
      "Offline music downloads · no song-count limit",
      "Exclusive profile tops and names",
      "AI voice calls with Coolerup AI",
      "FaceTime-style calls with Coolerup AI’s talking face",
      "Background music play when you leave the app",
    ],
    offline: true,
    musicOffline: true,
    backgroundPlay: true,
    aiCall: true,
    marketplace: true,
  },
];

/**
 * The lifetime tier.
 *
 * Deliberately *not* in `PLANS`: that array is the purchasable catalogue, and
 * nobody can buy this one. It exists so `planById("all")` resolves and every
 * perk check (`planIncludesOffline`, `hasPlanAccess`) answers "yes" for a
 * lifetime grant instead of falling through to the free tier.
 */
export const LIFETIME_PLAN: Plan = {
  id: "all",
  label: "All Access",
  emoji: "\u{1F451}",
  price: 0,
  perks: [
    "Everything in Plus, Pro and VIP",
    "Marketplace access",
    "Offline video downloads",
    "Offline music downloads",
    "Background play",
    "AI voice calls with Coolerup AI",
    "Beta features",
  ],
  offline: true,
  musicOffline: true,
  backgroundPlay: true,
  aiCall: true,
  marketplace: true,
};

export function planById(id?: string | null): Plan | undefined {
  if (id === LIFETIME_PLAN.id) return LIFETIME_PLAN;
  return PLANS.find((p) => p.id === id);
}

/** True when this plan id is the lifetime "everything" tier. */
export function isLifetimePlan(id?: string | null): boolean {
  return id === LIFETIME_PLAN.id;
}

/** True when the plan unlocks offline downloads (video or music). */
export function planIncludesOffline(id?: string | null): boolean {
  return Boolean(planById(id)?.offline);
}

/**
 * True when the plan unlocks offline *music* downloads.
 *
 * Music is included from Plus upwards; lifetime All Access also includes it.
 */
export function planIncludesMusicOffline(id?: string | null): boolean {
  return Boolean(planById(id)?.musicOffline);
}

/**
 * True when the plan unlocks background play.
 *
 * Background play is deliberately gated at VIP so Pro keeps offline video
 * downloads without keeping audio alive once the app is hidden. The lifetime
 * "all access" plan includes it.
 */
export function planIncludesBackgroundPlay(id?: string | null): boolean {
  return Boolean(planById(id)?.backgroundPlay);
}

/**
 * The cheapest plan that includes offline downloads.
 *
 * Used by the upsell copy so the prompt always names the plan a viewer would
 * actually have to buy. Falls back to the last plan if the catalogue ever
 * stops marking any tier as offline-capable.
 */
export function offlinePlan(): Plan {
  return PLANS.find((p) => p.offline) ?? PLANS[PLANS.length - 1]!;
}

/**
 * The cheapest plan that includes offline *music* downloads.
 *
 * Used by the Music tab's upsell so the prompt always names the plan a viewer
 * would actually have to buy for music.
 */
export function musicOfflinePlan(): Plan {
  return PLANS.find((p) => p.musicOffline) ?? PLANS[PLANS.length - 1]!;
}

/**
 * The cheapest plan that includes background play — VIP.
 *
 * Used by the upsell copy so the prompt always names the plan a listener would
 * actually have to buy for background play.
 */
export function backgroundPlayPlan(): Plan {
  return PLANS.find((p) => p.backgroundPlay) ?? PLANS[PLANS.length - 1]!;
}

/**
 * True when the plan unlocks the Marketplace tab.
 *
 * The Marketplace is a Plus perk, and Pro, VIP and the lifetime "all access"
 * grant all include it. Free accounts get an upsell instead of the tab.
 */
export function planIncludesMarketplace(id?: string | null): boolean {
  return Boolean(planById(id)?.marketplace);
}

/**
 * The cheapest plan that includes the Marketplace — Plus.
 *
 * Used by the Marketplace upsell so the prompt always names the plan a viewer
 * would actually have to buy.
 */
export function marketplacePlan(): Plan {
  return PLANS.find((p) => p.marketplace) ?? PLANS[PLANS.length - 1]!;
}

/**
 * True when the plan unlocks voice calls with Coolerup AI.
 *
 * Calling is deliberately gated at VIP so Plus and Pro keep their text
 * allowance without getting the live voice model. The lifetime "all access"
 * plan includes it.
 */
export function planIncludesAiCall(id?: string | null): boolean {
  return Boolean(planById(id)?.aiCall);
}

/**
 * The cheapest plan that includes AI voice calls — VIP.
 *
 * Used by the upsell copy so the prompt always names the plan a caller would
 * actually have to buy.
 */
export function aiCallPlan(): Plan {
  return PLANS.find((p) => p.aiCall) ?? PLANS[PLANS.length - 1]!;
}

/** Authoritative price in cents, or null when the plan id is unknown. */
export function planPriceCents(id?: string | null): number | null {
  const plan = planById(id);
  return plan ? Math.round(plan.price * 100) : null;
}
