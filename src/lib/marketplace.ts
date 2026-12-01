/**
 * Pure Marketplace pricing and purchase eligibility helpers.
 * Safe on both server and client (no browser or DB imports).
 */

/** Stripe card charges require at least $0.50 USD. */
export const MIN_MARKETPLACE_CARD_CENTS = 50;
export const MAX_MARKETPLACE_CARD_CENTS = 99_999_900;

export function marketplacePriceCents(
  priceDollars: number | string | null | undefined,
): number | null {
  const n =
    typeof priceDollars === "string" ? Number.parseFloat(priceDollars) : Number(priceDollars);
  if (!Number.isFinite(n) || n < 0) return null;
  const cents = Math.round(n * 100);
  if (cents > MAX_MARKETPLACE_CARD_CENTS) return null;
  return cents;
}

export function formatMarketplaceUsdFromCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  return `$${(safe / 100).toFixed(2)}`;
}

export type MarketplacePurchaseCheck =
  | { ok: true; priceCents: number }
  | {
      ok: false;
      reason: "free" | "below_minimum" | "already_sold" | "own_listing" | "invalid_price";
      message: string;
    };

export function checkMarketplaceCardPurchase(input: {
  price: number | string | null | undefined;
  isSold?: boolean | null | undefined;
  sellerId?: string | null | undefined;
  viewerId?: string | null | undefined;
}): MarketplacePurchaseCheck {
  if (input.isSold) {
    return { ok: false, reason: "already_sold", message: "This item has already been sold" };
  }
  if (input.sellerId && input.viewerId && input.sellerId === input.viewerId) {
    return { ok: false, reason: "own_listing", message: "This is your own listing" };
  }
  const cents = marketplacePriceCents(input.price);
  if (cents == null) {
    return { ok: false, reason: "invalid_price", message: "This listing has an invalid price" };
  }
  if (cents === 0) {
    return { ok: false, reason: "free", message: "This item is free — message the seller" };
  }
  if (cents < MIN_MARKETPLACE_CARD_CENTS) {
    return {
      ok: false,
      reason: "below_minimum",
      message: "Card checkout requires at least $0.50 — message the seller instead",
    };
  }
  return { ok: true, priceCents: cents };
}
