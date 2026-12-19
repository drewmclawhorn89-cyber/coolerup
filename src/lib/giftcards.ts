/**
 * Gift card catalogue.
 *
 * These are real, redeemable gift cards from real retailers. The shop shows the
 * brand, the fixed denominations that brand actually sells, and the delivery
 * email the code gets sent to.
 *
 * IMPORTANT: prices live here (not in the UI) and are re-checked on the server
 * before a card is charged, so a tampered client cannot buy a $100 card for $1.
 * Keep this file free of React and browser APIs so the server can import it.
 */

export type GiftCardBrand = {
  /** Stable id used in orders and by the fulfilment provider. */
  id: string;
  /** Retailer name as it appears on the card. */
  name: string;
  /** Short line shown under the name. */
  blurb: string;
  /** Emoji stand-in for the logo (works offline, no trademark assets). */
  emoji: string;
  /** Tailwind gradient classes for the card face. */
  face: string;
  /** Denominations the retailer actually sells, in whole dollars. */
  amounts: number[];
  /** Categories used by the shop filter chips. */
  tags: GiftCardTag[];
  /** Provider product id (Tremendous / Tango style slug). */
  providerProductId: string;
};

export type GiftCardTag = "all" | "shopping" | "gaming" | "streaming" | "food" | "prepaid";

export const GIFT_CARD_TAGS: { id: GiftCardTag; label: string }[] = [
  { id: "all", label: "All" },
  { id: "shopping", label: "Shopping" },
  { id: "gaming", label: "Gaming" },
  { id: "streaming", label: "Streaming" },
  { id: "food", label: "Food & drink" },
  { id: "prepaid", label: "Prepaid" },
];

export const GIFT_CARDS: GiftCardBrand[] = [
  {
    id: "visa-prepaid",
    name: "Visa Prepaid",
    blurb: "Real Virtual Visa — spend anywhere Visa is accepted",
    emoji: "💳",
    face: "from-indigo-600 via-blue-700 to-slate-900",
    amounts: [10, 25, 50, 100, 200, 500],
    tags: ["prepaid", "shopping"],
    providerProductId: "Q24BD9EZ332JT",
  },
  {
    id: "amazon",
    name: "Amazon",
    blurb: "Millions of items, one code",
    emoji: "📦",
    face: "from-orange-500 via-amber-500 to-yellow-400",
    amounts: [10, 25, 50, 100, 200],
    tags: ["shopping"],
    providerProductId: "amazon-us",
  },
  {
    id: "apple",
    name: "Apple",
    blurb: "Apps, games, music and iCloud",
    emoji: "",
    face: "from-neutral-700 via-neutral-900 to-black",
    amounts: [10, 15, 25, 50, 100],
    tags: ["shopping", "streaming"],
    providerProductId: "apple-us",
  },
  {
    id: "google-play",
    name: "Google Play",
    blurb: "Apps, games, films and books",
    emoji: "▶",
    face: "from-sky-500 via-emerald-500 to-yellow-400",
    amounts: [10, 15, 25, 50, 100],
    tags: ["shopping", "streaming"],
    providerProductId: "google-play-us",
  },
  {
    id: "playstation",
    name: "PlayStation",
    blurb: "PS Store credit and PS Plus",
    emoji: "🎮",
    face: "from-blue-700 via-blue-900 to-slate-900",
    amounts: [10, 25, 50, 100],
    tags: ["gaming"],
    providerProductId: "playstation-us",
  },
  {
    id: "xbox",
    name: "Xbox",
    blurb: "Games, add-ons and Game Pass",
    emoji: "🎮",
    face: "from-green-600 via-emerald-700 to-green-900",
    amounts: [10, 15, 25, 50, 100],
    tags: ["gaming"],
    providerProductId: "xbox-us",
  },
  {
    id: "steam",
    name: "Steam",
    blurb: "Wallet credit for the Steam store",
    emoji: "💻",
    face: "from-slate-700 via-slate-900 to-black",
    amounts: [20, 50, 100],
    tags: ["gaming"],
    providerProductId: "steam-us",
  },
  {
    id: "roblox",
    name: "Roblox",
    blurb: "Robux for avatar gear and games",
    emoji: "🧩",
    face: "from-red-500 via-rose-600 to-red-800",
    amounts: [10, 25, 50],
    tags: ["gaming"],
    providerProductId: "roblox-us",
  },
  {
    id: "netflix",
    name: "Netflix",
    blurb: "Pay for a month of streaming",
    emoji: "🍿",
    face: "from-red-600 via-red-700 to-neutral-900",
    amounts: [25, 50, 100],
    tags: ["streaming"],
    providerProductId: "netflix-us",
  },
  {
    id: "spotify",
    name: "Spotify",
    blurb: "Premium months, no ads",
    emoji: "🎵",
    face: "from-green-500 via-emerald-600 to-green-800",
    amounts: [10, 30, 60],
    tags: ["streaming"],
    providerProductId: "spotify-us",
  },
  {
    id: "starbucks",
    name: "Starbucks",
    blurb: "Coffee runs and cake pops",
    emoji: "☕",
    face: "from-emerald-700 via-green-800 to-emerald-950",
    amounts: [10, 25, 50],
    tags: ["food"],
    providerProductId: "starbucks-us",
  },
  {
    id: "doordash",
    name: "DoorDash",
    blurb: "Delivery from the places you love",
    emoji: "🛵",
    face: "from-red-500 via-rose-600 to-red-900",
    amounts: [15, 25, 50],
    tags: ["food"],
    providerProductId: "doordash-us",
  },
];

/** Flat service fee added on top of the face value, in cents. */
export const GIFT_CARD_FEE_CENTS = 0;

export const FREE_GIFT_CARD_LIMIT_PER_DAY = 5;

export const FREE_GIFT_CARD_OFFERS = [
  { cardId: "amazon", amount: 10 },
  { cardId: "starbucks", amount: 10 },
  { cardId: "spotify", amount: 10 },
  { cardId: "visa-prepaid", amount: 25 },
] as const;

export function giftCardById(id: string): GiftCardBrand | undefined {
  return GIFT_CARDS.find((c) => c.id === id);
}

/** True when the retailer actually sells that denomination. */
export function isAllowedAmount(card: GiftCardBrand, amount: number): boolean {
  return Number.isInteger(amount) && card.amounts.includes(amount);
}

/**
 * What the buyer is charged, in cents. Computed from the catalogue so the
 * client can display it and the server can verify it.
 */
export function giftCardPriceCents(cardId: string, amount: number): number | null {
  const card = giftCardById(cardId);
  if (!card || !isAllowedAmount(card, amount)) return null;
  return amount * 100 + GIFT_CARD_FEE_CENTS;
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** Masks a code for the order list: keeps the first and last 4 characters. */
export function maskCode(code: string): string {
  const clean = code.trim();
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export type GiftCardOrderStatus = "pending" | "delivered" | "failed";

export type GiftCardOrder = {
  id: string;
  card_id: string;
  card_name: string;
  amount_cents: number;
  recipient_email: string;
  status: GiftCardOrderStatus;
  code: string | null;
  redemption_url: string | null;
  created_at: string;
};

function freeGiftCardKey(handle: string): string {
  return `coolerup-free-gift-cards:${handle.toLowerCase()}`;
}

export function getFreeGiftCardClaims(
  handle?: string | null,
): Array<{ date: string; cardId: string; amount: number; claimedAt: string }> {
  if (!handle || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(freeGiftCardKey(handle));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function freeGiftCardClaimsRemaining(handle?: string | null): number {
  if (!handle || typeof window === "undefined") return FREE_GIFT_CARD_LIMIT_PER_DAY;
  const today = new Date().toISOString().slice(0, 10);
  const claims = getFreeGiftCardClaims(handle).filter((entry) => entry.date === today);
  return Math.max(0, FREE_GIFT_CARD_LIMIT_PER_DAY - claims.length);
}

export function claimFreeGiftCard(
  handle: string | null,
  cardId: string,
): { card: GiftCardBrand; amount: number; remaining: number } {
  if (!handle || typeof window === "undefined") {
    throw new Error("Sign in to claim a free gift card");
  }

  const card = giftCardById(cardId);
  if (!card) {
    throw new Error("That free gift card is not available");
  }

  const offer = FREE_GIFT_CARD_OFFERS.find((entry) => entry.cardId === cardId);
  if (!offer) {
    throw new Error("That free gift card is not available today");
  }

  const today = new Date().toISOString().slice(0, 10);
  const claims = getFreeGiftCardClaims(handle).filter((entry) => entry.date === today);
  if (claims.length >= FREE_GIFT_CARD_LIMIT_PER_DAY) {
    throw new Error("You've reached the 5 free gift card limit for today.");
  }

  const nextClaims = [
    ...claims,
    { date: today, cardId, amount: offer.amount, claimedAt: new Date().toISOString() },
  ];
  window.localStorage.setItem(freeGiftCardKey(handle), JSON.stringify(nextClaims));

  return {
    card,
    amount: offer.amount,
    remaining: Math.max(0, FREE_GIFT_CARD_LIMIT_PER_DAY - nextClaims.length),
  };
}

export type CreatorGiftCardStats = {
  followers: number;
  likes: number;
  posts: number;
  views: number;
  comments: number;
};

export type GiftCardStatMetric = keyof CreatorGiftCardStats;

export type GiftCardMilestoneReq = Partial<CreatorGiftCardStats>;

export type FreeMilestoneGiftCard = {
  id: string;
  name: string;
  /** Face value in USD — always unlocked for $0 (free). */
  valueUsd: number;
  blurb: string;
  emoji: string;
  face: string;
  tags: Exclude<GiftCardTag, "all">[];
  requirements: GiftCardMilestoneReq;
};

export const FREE_MILESTONE_GIFT_CARDS: FreeMilestoneGiftCard[] = [
  {
    id: "free-starbucks-5",
    name: "Starbucks",
    valueUsd: 5,
    blurb: "Free $5 coffee reward when you start growing",
    emoji: "☕",
    face: "from-emerald-700 via-green-800 to-emerald-950",
    tags: ["food"],
    requirements: { followers: 5, likes: 10, posts: 1 },
  },
  {
    id: "free-dunkin-5",
    name: "Dunkin'",
    valueUsd: 5,
    blurb: "Iced coffee and donuts unlocked with early engagement",
    emoji: "🍩",
    face: "from-orange-500 via-pink-600 to-rose-700",
    tags: ["food"],
    requirements: { followers: 10, likes: 25, posts: 1 },
  },
  {
    id: "free-spotify-10",
    name: "Spotify",
    valueUsd: 10,
    blurb: "Ad-free music listening unlocked by likes and followers",
    emoji: "🎵",
    face: "from-green-500 via-emerald-600 to-green-900",
    tags: ["streaming"],
    requirements: { followers: 25, likes: 50, posts: 2 },
  },
  {
    id: "free-roblox-10",
    name: "Roblox",
    valueUsd: 10,
    blurb: "Free Robux gift card unlocked with creator milestones",
    emoji: "🧩",
    face: "from-red-500 via-rose-600 to-red-900",
    tags: ["gaming"],
    requirements: { followers: 40, likes: 100, posts: 3 },
  },
  {
    id: "free-mcdonalds-10",
    name: "McDonald's",
    valueUsd: 10,
    blurb: "Free meal reward unlocked with comments and likes",
    emoji: "🍟",
    face: "from-red-600 via-amber-500 to-red-800",
    tags: ["food"],
    requirements: { followers: 50, likes: 120, comments: 5 },
  },
  {
    id: "free-doordash-15",
    name: "DoorDash",
    valueUsd: 15,
    blurb: "Free food delivery credit for active creators",
    emoji: "🛵",
    face: "from-red-500 via-rose-600 to-red-900",
    tags: ["food"],
    requirements: { followers: 75, likes: 200, posts: 5 },
  },
  {
    id: "free-chickfila-15",
    name: "Chick-fil-A",
    valueUsd: 15,
    blurb: "Free meal card unlocked via views and likes",
    emoji: "🥪",
    face: "from-red-600 via-rose-700 to-neutral-900",
    tags: ["food"],
    requirements: { followers: 100, likes: 250, views: 500 },
  },
  {
    id: "free-chipotle-15",
    name: "Chipotle",
    valueUsd: 15,
    blurb: "Burrito bowls on the house once you hit 120 followers",
    emoji: "🌯",
    face: "from-amber-800 via-stone-800 to-red-950",
    tags: ["food"],
    requirements: { followers: 120, likes: 300, comments: 10 },
  },
  {
    id: "free-target-15",
    name: "Target",
    valueUsd: 15,
    blurb: "Everyday essentials and gear unlocked for free",
    emoji: "🎯",
    face: "from-red-600 via-red-700 to-rose-950",
    tags: ["shopping"],
    requirements: { followers: 150, likes: 400, posts: 5 },
  },
  {
    id: "free-tacobell-15",
    name: "Taco Bell",
    valueUsd: 15,
    blurb: "Late-night cravings unlocked with video views",
    emoji: "🌮",
    face: "from-purple-600 via-fuchsia-700 to-indigo-950",
    tags: ["food"],
    requirements: { followers: 175, likes: 450, views: 1_000 },
  },
  {
    id: "free-apple-15",
    name: "Apple",
    valueUsd: 15,
    blurb: "Apps, games, music, and iCloud storage for free",
    emoji: "",
    face: "from-neutral-700 via-neutral-900 to-black",
    tags: ["shopping", "streaming"],
    requirements: { followers: 200, likes: 500, views: 1_500 },
  },
  {
    id: "free-google-play-15",
    name: "Google Play",
    valueUsd: 15,
    blurb: "Free Android apps, games, and movies",
    emoji: "▶",
    face: "from-sky-500 via-emerald-500 to-teal-900",
    tags: ["shopping", "streaming"],
    requirements: { followers: 250, likes: 600, posts: 8 },
  },
  {
    id: "free-hulu-15",
    name: "Hulu",
    valueUsd: 15,
    blurb: "Stream shows and originals unlocked with engagement",
    emoji: "📺",
    face: "from-emerald-500 via-green-600 to-slate-900",
    tags: ["streaming"],
    requirements: { followers: 300, likes: 750, views: 2_000 },
  },
  {
    id: "free-nintendo-20",
    name: "Nintendo eShop",
    valueUsd: 20,
    blurb: "Switch games & DLC unlocked for dedicated creators",
    emoji: "🕹️",
    face: "from-red-600 via-red-700 to-neutral-950",
    tags: ["gaming"],
    requirements: { followers: 350, likes: 900, posts: 10 },
  },
  {
    id: "free-steam-20",
    name: "Steam",
    valueUsd: 20,
    blurb: "PC games and wallet credit earned by your community",
    emoji: "💻",
    face: "from-slate-700 via-slate-900 to-black",
    tags: ["gaming"],
    requirements: { followers: 500, likes: 1_200, views: 3_000 },
  },
  {
    id: "free-xbox-25",
    name: "Xbox",
    valueUsd: 25,
    blurb: "Game Pass Ultimate and store credit for $0",
    emoji: "🎮",
    face: "from-green-600 via-emerald-700 to-green-950",
    tags: ["gaming"],
    requirements: { followers: 600, likes: 1_500, posts: 12 },
  },
  {
    id: "free-playstation-25",
    name: "PlayStation",
    valueUsd: 25,
    blurb: "PS Store credit and PS Plus unlocked for free",
    emoji: "🎮",
    face: "from-blue-700 via-blue-900 to-slate-950",
    tags: ["gaming"],
    requirements: { followers: 750, likes: 2_000, views: 5_000 },
  },
  {
    id: "free-netflix-25",
    name: "Netflix",
    valueUsd: 25,
    blurb: "Free streaming credit when you reach 1,000 followers",
    emoji: "🍿",
    face: "from-red-600 via-red-800 to-neutral-950",
    tags: ["streaming"],
    requirements: { followers: 1_000, likes: 3_000, posts: 15 },
  },
  {
    id: "free-ubereats-25",
    name: "Uber Eats",
    valueUsd: 25,
    blurb: "Meals delivered free when your videos take off",
    emoji: "🥡",
    face: "from-emerald-600 via-zinc-900 to-black",
    tags: ["food"],
    requirements: { followers: 1_250, likes: 3_500, views: 7_500 },
  },
  {
    id: "free-walmart-25",
    name: "Walmart",
    valueUsd: 25,
    blurb: "Shop groceries, tech, and home goods for free",
    emoji: "🛒",
    face: "from-blue-600 via-sky-700 to-blue-950",
    tags: ["shopping"],
    requirements: { followers: 1_500, likes: 4_500, posts: 20 },
  },
  {
    id: "free-nike-50",
    name: "Nike",
    valueUsd: 50,
    blurb: "Sneakers and athletic gear unlocked by top creators",
    emoji: "👟",
    face: "from-zinc-800 via-neutral-900 to-black",
    tags: ["shopping"],
    requirements: { followers: 2_500, likes: 7_500, views: 15_000 },
  },
  {
    id: "free-sephora-50",
    name: "Sephora",
    valueUsd: 50,
    blurb: "Beauty and skincare favorites unlocked at 3.5k followers",
    emoji: "✨",
    face: "from-neutral-800 via-rose-950 to-black",
    tags: ["shopping"],
    requirements: { followers: 3_500, likes: 10_000, views: 25_000 },
  },
  {
    id: "free-amazon-50",
    name: "Amazon",
    valueUsd: 50,
    blurb: "$50 shopping code unlocked at 5,000 followers",
    emoji: "📦",
    face: "from-orange-500 via-amber-600 to-yellow-700",
    tags: ["shopping"],
    requirements: { followers: 5_000, likes: 15_000, posts: 25, views: 40_000 },
  },
  {
    id: "free-bestbuy-50",
    name: "Best Buy",
    valueUsd: 50,
    blurb: "Creator cameras, mics, and electronics for free",
    emoji: "🎧",
    face: "from-blue-700 via-indigo-800 to-amber-500",
    tags: ["shopping", "gaming"],
    requirements: { followers: 7_500, likes: 25_000, views: 60_000 },
  },
  {
    id: "free-visa-100",
    name: "Visa Prepaid",
    valueUsd: 100,
    blurb: "Spend $100 anywhere Visa is accepted — unlocked at 10k followers",
    emoji: "💳",
    face: "from-indigo-600 via-blue-800 to-slate-950",
    tags: ["prepaid", "shopping"],
    requirements: { followers: 10_000, likes: 50_000, views: 100_000, posts: 30 },
  },
];

const STAT_LABELS: Record<GiftCardStatMetric, string> = {
  followers: "followers",
  likes: "likes",
  posts: "posts",
  views: "views",
  comments: "comments",
};

export type GiftCardMilestoneCheck = {
  metric: GiftCardStatMetric;
  label: string;
  current: number;
  required: number;
  met: boolean;
};

export type GiftCardMilestoneEvaluation = {
  unlocked: boolean;
  progressPct: number;
  checks: GiftCardMilestoneCheck[];
};

export function freeMilestoneGiftCardById(id: string): FreeMilestoneGiftCard | undefined {
  return FREE_MILESTONE_GIFT_CARDS.find((card) => card.id === id);
}

export function evaluateGiftCardMilestone(
  card: FreeMilestoneGiftCard,
  stats: CreatorGiftCardStats,
): GiftCardMilestoneEvaluation {
  const entries = (
    Object.entries(card.requirements) as [GiftCardStatMetric, number | undefined][]
  ).filter(
    (pair): pair is [GiftCardStatMetric, number] => typeof pair[1] === "number" && pair[1] > 0,
  );

  if (entries.length === 0) {
    return { unlocked: true, progressPct: 100, checks: [] };
  }

  let totalRatio = 0;
  const checks: GiftCardMilestoneCheck[] = entries.map(([metric, required]) => {
    const rawCurrent = stats[metric];
    const current = Number.isFinite(rawCurrent) ? Math.max(0, Math.trunc(rawCurrent)) : 0;
    const met = current >= required;
    totalRatio += Math.min(1, current / required);
    return {
      metric,
      label: STAT_LABELS[metric],
      current,
      required,
      met,
    };
  });

  return {
    unlocked: checks.every((c) => c.met),
    progressPct: Math.round((totalRatio / checks.length) * 100),
    checks,
  };
}

export type ClaimedFreeMilestoneGiftCard = {
  cardId: string;
  cardName: string;
  valueUsd: number;
  code: string;
  claimedAt: string;
};

function milestoneClaimsKey(handle: string): string {
  return `coolerup-milestone-giftcards:${handle.trim().replace(/^@+/, "").toLowerCase()}`;
}

export function generateMilestoneRewardCode(cardId: string): string {
  const prefix =
    cardId
      .replace(/^free-/, "")
      .replace(/[^a-z0-9]/gi, "")
      .slice(0, 4)
      .toUpperCase() || "GIFT";
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const segment = (len: number) => {
    const bytes = new Uint8Array(len);
    if (
      typeof globalThis.crypto !== "undefined" &&
      typeof globalThis.crypto.getRandomValues === "function"
    ) {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < len; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  };
  return `${prefix}-${segment(4)}-${segment(4)}-${segment(4)}`;
}

export function getClaimedFreeMilestoneGiftCards(
  handle?: string | null,
): ClaimedFreeMilestoneGiftCard[] {
  if (!handle || typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(milestoneClaimsKey(handle));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function claimFreeMilestoneGiftCard(
  handle: string | null | undefined,
  cardId: string,
  stats: CreatorGiftCardStats,
  issuedCode?: string,
): ClaimedFreeMilestoneGiftCard {
  if (!handle || typeof window === "undefined") {
    throw new Error("Sign in to claim a free gift card");
  }
  const card = freeMilestoneGiftCardById(cardId);
  if (!card) {
    throw new Error("That free gift card is not available");
  }

  const existing = getClaimedFreeMilestoneGiftCards(handle);
  const already = existing.find((item) => item.cardId === card.id);
  if (already) return already;

  const evaluation = evaluateGiftCardMilestone(card, stats);
  if (!evaluation.unlocked) {
    const firstMissing = evaluation.checks.find((c) => !c.met);
    if (firstMissing) {
      const remaining = firstMissing.required - firstMissing.current;
      throw new Error(
        `Locked: need ${remaining.toLocaleString()} more ${firstMissing.label} to unlock ${card.name}.`,
      );
    }
    throw new Error(`Locked: reach the milestones to unlock ${card.name}.`);
  }

  const claimed: ClaimedFreeMilestoneGiftCard = {
    cardId: card.id,
    cardName: card.name,
    valueUsd: card.valueUsd,
    code: issuedCode?.trim() || generateMilestoneRewardCode(card.id),
    claimedAt: new Date().toISOString(),
  };

  try {
    window.localStorage.setItem(milestoneClaimsKey(handle), JSON.stringify([claimed, ...existing]));
  } catch {
    // Ignore storage quota errors
  }
  return claimed;
}
