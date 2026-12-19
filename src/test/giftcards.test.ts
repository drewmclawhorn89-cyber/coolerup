import { describe, expect, it, beforeEach } from "vitest";
import {
  FREE_MILESTONE_GIFT_CARDS,
  GIFT_CARDS,
  GIFT_CARD_FEE_CENTS,
  claimFreeMilestoneGiftCard,
  evaluateGiftCardMilestone,
  formatUsd,
  freeMilestoneGiftCardById,
  giftCardById,
  giftCardPriceCents,
  isAllowedAmount,
  isEmail,
  maskCode,
} from "@/lib/giftcards";

/**
 * The shop sells real gift cards, so the catalogue is the price list. These
 * tests pin the rules the server relies on when it charges a card.
 */

describe("gift card catalogue", () => {
  it("has unique ids and at least one denomination per card", () => {
    const ids = GIFT_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    GIFT_CARDS.forEach((card) => {
      expect(card.amounts.length).toBeGreaterThan(0);
      expect(card.providerProductId).toBeTruthy();
      expect(card.name).toBeTruthy();
    });
  });

  it("only lists whole-dollar denominations", () => {
    GIFT_CARDS.forEach((card) => {
      card.amounts.forEach((amount) => {
        expect(Number.isInteger(amount)).toBe(true);
        expect(amount).toBeGreaterThan(0);
      });
    });
  });

  it("looks cards up by id", () => {
    expect(giftCardById("amazon")?.name).toBe("Amazon");
    expect(giftCardById("visa-prepaid")?.name).toBe("Visa Prepaid");
    expect(giftCardById("visa-prepaid")?.providerProductId).toBe("Q24BD9EZ332JT");
    expect(giftCardById("visa-prepaid")?.amounts).toEqual([10, 25, 50, 100, 200, 500]);
    expect(giftCardById("not-a-card")).toBeUndefined();
  });
});

describe("giftCardPriceCents", () => {
  it("charges face value plus the flat fee", () => {
    expect(giftCardPriceCents("amazon", 25)).toBe(2500 + GIFT_CARD_FEE_CENTS);
    expect(giftCardPriceCents("steam", 100)).toBe(10000 + GIFT_CARD_FEE_CENTS);
  });

  it("rejects amounts the retailer does not sell", () => {
    // Steam sells 20/50/100 — not 25.
    expect(giftCardPriceCents("steam", 25)).toBeNull();
    expect(giftCardPriceCents("amazon", 0)).toBeNull();
    expect(giftCardPriceCents("amazon", 12.5)).toBeNull();
    expect(giftCardPriceCents("amazon", -25)).toBeNull();
  });

  it("rejects unknown cards", () => {
    expect(giftCardPriceCents("made-up", 25)).toBeNull();
  });

  it("never returns a price lower than face value", () => {
    GIFT_CARDS.forEach((card) => {
      card.amounts.forEach((amount) => {
        const cents = giftCardPriceCents(card.id, amount);
        expect(cents).not.toBeNull();
        expect(cents!).toBeGreaterThanOrEqual(amount * 100);
      });
    });
  });
});

describe("isAllowedAmount", () => {
  it("matches the catalogue", () => {
    const amazon = giftCardById("amazon")!;
    expect(isAllowedAmount(amazon, 25)).toBe(true);
    expect(isAllowedAmount(amazon, 30)).toBe(false);
  });
});

describe("helpers", () => {
  it("formats cents as dollars", () => {
    expect(formatUsd(2500)).toBe("$25.00");
    expect(formatUsd(1999)).toBe("$19.99");
  });

  it("validates delivery emails", () => {
    expect(isEmail("drew@example.com")).toBe(true);
    expect(isEmail("drew@example")).toBe(false);
    expect(isEmail("not-an-email")).toBe(false);
    expect(isEmail("")).toBe(false);
  });

  it("masks codes without hiding short ones", () => {
    expect(maskCode("ABCD1234EFGH")).toBe("ABCD••••EFGH");
    expect(maskCode("ABC123")).toBe("ABC123");
  });
});

describe("free milestone gift cards", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("offers at least 20 unique free gift cards with milestone requirements", () => {
    expect(FREE_MILESTONE_GIFT_CARDS.length).toBeGreaterThanOrEqual(20);
    const ids = FREE_MILESTONE_GIFT_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const card of FREE_MILESTONE_GIFT_CARDS) {
      expect(card.valueUsd).toBeGreaterThan(0);
      expect(Object.keys(card.requirements).length).toBeGreaterThan(0);
    }
  });

  it("evaluates milestone progress and blocks locked claims", () => {
    const starterCard = freeMilestoneGiftCardById(FREE_MILESTONE_GIFT_CARDS[0]!.id)!;
    const lockedEval = evaluateGiftCardMilestone(starterCard, {
      followers: 0,
      likes: 0,
      posts: 0,
      views: 0,
      comments: 0,
    });
    expect(lockedEval.unlocked).toBe(false);
    expect(lockedEval.progressPct).toBe(0);

    expect(() =>
      claimFreeMilestoneGiftCard("creator", starterCard.id, {
        followers: 0,
        likes: 0,
        posts: 0,
        views: 0,
        comments: 0,
      }),
    ).toThrow(/Locked/i);
  });

  it("unlocks and generates a claim code once creator stats satisfy all requirements", () => {
    const visa = freeMilestoneGiftCardById("free-visa-100")!;
    const stats = {
      followers: 10_500,
      likes: 55_000,
      posts: 35,
      views: 120_000,
      comments: 500,
    };
    const evalResult = evaluateGiftCardMilestone(visa, stats);
    expect(evalResult.unlocked).toBe(true);
    expect(evalResult.progressPct).toBe(100);

    const claimed = claimFreeMilestoneGiftCard("creator", visa.id, stats);
    expect(claimed.cardId).toBe("free-visa-100");
    expect(claimed.valueUsd).toBe(100);
    expect(claimed.code.length).toBeGreaterThan(8);
  });
});
