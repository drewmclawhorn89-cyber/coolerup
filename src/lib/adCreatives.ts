/**
 * The ad creatives Coolerup shows in the Videos tab.
 *
 * These are Coolerup's own promos, not third-party ad network slots: the
 * advertiser is us, so nothing here can be a fake or an outside tracking pixel.
 */
export type AdCreative = {
  title: string;
  body: string;
  /** Where the ad sends you when you tap it. */
  to?: string;
};

export const AD_CREATIVES: AdCreative[] = [
  {
    title: "Coolerup Plus",
    body: "100 AI text messages per month, plus offline video and music downloads.",
    to: "/paywall",
  },
  {
    title: "Post your own video",
    body: "Uploads are free and take about a minute. Your feed, your rules.",
    to: "/upload-full",
  },
  {
    title: "Coolerup AI",
    body: "Text it, call it, or FaceTime it — calling is a VIP perk.",
    to: "/paywall",
  },
  {
    title: "Find your vibe",
    body: "Explore tags and hashtags for the corner of Coolerup you like best.",
    to: "/explore",
  },
];

/** A creative for this slot, picked at random. */
export function pickAd(): AdCreative {
  return AD_CREATIVES[Math.floor(Math.random() * AD_CREATIVES.length)] ?? AD_CREATIVES[0]!;
}
