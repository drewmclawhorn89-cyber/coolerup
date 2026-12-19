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
  /** price in USD per month (0 = free) */
  price: number;
  /** Minimum followers needed to unlock this plan for free. */
  requiredFollowers: number;
  perks: string[];
  /**
   * Whether the plan unlocks offline *video* downloads.
   *
   * Offline video downloads are included on Plus, Pro and VIP;
   * accounts without an unlocked plan see a locked toggle with a prompt.
   * Offline *music* has its own allowance — see `musicOffline`.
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
   * Background play is deliberately gated at VIP (plus the lifetime "all access" grant).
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
  /** Highest video quality unlocked by this plan (defaults to 1080p for base plans). */
  maxQuality?: "1080p" | "4k" | "8k";
};

/** Follower thresholds required to unlock each free subscription tier. */
export const PLAN_FOLLOWER_REQUIREMENTS = {
  plus: 100,
  pro: 200,
  vip: 300,
  all: 0,
} as const;

const OWNER_HANDLE = "drewmclawhorn3";
const OWNER_SEEDED_FOLLOWERS = 10_250;

export const PLANS: Plan[] = [
  {
    id: "plus",
    label: "Plus",
    emoji: "\u2b50",
    price: 0,
    requiredFollowers: PLAN_FOLLOWER_REQUIREMENTS.plus,
    perks: [
      "Plus badge on your profile",
      "100 Coolerup AI text messages per month · resets on the 1st at midnight UTC",
      "Save up to 20 videos offline on this device",
      "Save up to 20 songs offline on this device",
    ],
    offline: true,
    musicOffline: true,
    backgroundPlay: false,
    aiCall: false,
  },
  {
    id: "pro",
    label: "Pro",
    emoji: "\ud83d\ude80",
    price: 0,
    requiredFollowers: PLAN_FOLLOWER_REQUIREMENTS.pro,
    perks: [
      "Pro badge on your profile",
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
  },
  {
    id: "vip",
    label: "VIP",
    emoji: "\ud83d\udc51",
    price: 0,
    requiredFollowers: PLAN_FOLLOWER_REQUIREMENTS.vip,
    perks: [
      "VIP badge on your profile",
      "300 Coolerup AI text messages per month · resets on the 1st at midnight UTC",
      "Ad-free feed and Videos-tab viewing",
      "Offline video downloads · no video-count limit",
      "Offline music downloads · no song-count limit",
      "Exclusive profile tops and names",
      "AI voice calls with Coolerup AI",
      "FaceTime-style calls with Coolerup AI’s talking face",
      "Background play — music keeps playing when you leave the app",
    ],
    offline: true,
    musicOffline: true,
    backgroundPlay: true,
    aiCall: true,
  },
];

/**
 * Paid Ultra HD video quality plans. Kept separate from `PLANS` so free-tier
 * trials and follower unlocks stay $0 while 4K ($1.99/mo) and 8K ($2.99/mo)
 * use authoritative paid billing and never overwrite Plus/Pro/VIP.
 */
export const QUALITY_PLANS: Plan[] = [
  {
    id: "4k",
    label: "4K Ultra HD",
    emoji: "✨",
    price: 1.99,
    requiredFollowers: 0,
    perks: [
      "Watch, record, go live & export in 4K (2160p) Ultra HD",
      "Automatic smart 4K playback on fast connections",
      "Monthly subscription · $1.99/mo · cancel anytime",
    ],
    offline: false,
    musicOffline: false,
    backgroundPlay: false,
    aiCall: false,
    maxQuality: "4k",
  },
  {
    id: "8k",
    label: "8K Ultra HD",
    emoji: "💎",
    price: 2.99,
    requiredFollowers: 0,
    perks: [
      "Watch, record, go live & export in 8K (4320p) Ultra HD",
      "Includes full 4K (2160p) Ultra HD access",
      "Maximum bitrate capture, live screen-share & studio export",
      "Monthly subscription · $2.99/mo · cancel anytime",
    ],
    offline: false,
    musicOffline: false,
    backgroundPlay: false,
    aiCall: false,
    maxQuality: "8k",
  },
];

export const ALL_PLANS: Plan[] = [...PLANS, ...QUALITY_PLANS];

export type QualityPlanId = "4k" | "8k";

export function isQualityPlanId(id?: string | null): id is QualityPlanId {
  return id === "4k" || id === "8k";
}

/**
 * The lifetime tier.
 *
 * Deliberately *not* in `PLANS`: that array is the main subscription catalogue,
 * and nobody can buy this one. It exists so `planById("all")` resolves and every
 * perk check (`planIncludesOffline`, `hasPlanAccess`) answers "yes" for a
 * lifetime grant instead of falling through to the free tier.
 */
export const LIFETIME_PLAN: Plan = {
  id: "all",
  label: "All Access",
  emoji: "\u{1F451}",
  price: 0,
  requiredFollowers: PLAN_FOLLOWER_REQUIREMENTS.all,
  perks: [
    "Everything in Plus, Pro and VIP",
    "4K & 8K Ultra HD streaming, capture and export",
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
  maxQuality: "8k",
};

export function planById(id?: string | null): Plan | undefined {
  if (id === LIFETIME_PLAN.id) return LIFETIME_PLAN;
  return PLANS.find((p) => p.id === id) ?? QUALITY_PLANS.find((p) => p.id === id);
}

/** Followers required to unlock the given plan id (0 when unknown or all-access). */
export function requiredFollowersForPlan(id?: string | null): number {
  return planById(id)?.requiredFollowers ?? 0;
}

/** Whether a user with `followerCount` (plus owner/admin status) can claim `planId`. */
export function meetsPlanFollowerRequirement(
  planId: string | null | undefined,
  followerCount: number,
  isAdmin = false,
  handle?: string | null,
): boolean {
  const plan = planById(planId);
  if (!plan || plan.price > 0) return false;
  if (isAdmin) return true;
  const cleanHandle = (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
  const safe = Number.isFinite(followerCount) ? Math.max(0, Math.trunc(followerCount)) : 0;
  const effective = cleanHandle === OWNER_HANDLE ? Math.max(OWNER_SEEDED_FOLLOWERS, safe) : safe;
  return effective >= plan.requiredFollowers;
}

/** Format plan price cleanly — returns "Free" when the plan costs $0. */
export function formatPlanPrice(price?: number | null): string {
  if (!price || price <= 0) return "Free";
  return `$${price.toFixed(2)}`;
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
 * The entry-level plan that includes offline downloads.
 */
export function offlinePlan(): Plan {
  return PLANS.find((p) => p.offline) ?? PLANS[PLANS.length - 1]!;
}

/**
 * The entry-level plan that includes offline *music* downloads.
 */
export function musicOfflinePlan(): Plan {
  return PLANS.find((p) => p.musicOffline) ?? PLANS[PLANS.length - 1]!;
}

/**
 * The entry-level plan that includes background play — VIP.
 */
export function backgroundPlayPlan(): Plan {
  return PLANS.find((p) => p.backgroundPlay) ?? PLANS[PLANS.length - 1]!;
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
 * The entry-level plan that includes AI voice calls — VIP.
 */
export function aiCallPlan(): Plan {
  return PLANS.find((p) => p.aiCall) ?? PLANS[PLANS.length - 1]!;
}

/** Authoritative price in cents, or null when the plan id is unknown. */
export function planPriceCents(id?: string | null): number | null {
  const plan = planById(id);
  return plan ? Math.round(plan.price * 100) : null;
}
