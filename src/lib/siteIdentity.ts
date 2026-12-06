/** Public links must never advertise a preview or alternate deployment origin. */
export const SITE_URL = "https://coolerloop.app";
export const SITE_TITLE = "Coolerup — Watch Videos, Discover Creators & Share Your World";
export const SITE_DESCRIPTION =
  "Watch short videos and full-length videos, discover creators, enjoy music and share your world on Coolerup, the free social app by Drew McLawhorn.";

export function publicUrl(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("Public links require an app-relative path");
  }
  return new URL(path, SITE_URL).href;
}

export const SITE_SCHEMA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: "Coolerup",
      description: SITE_DESCRIPTION,
      inLanguage: "en",
    },
    {
      "@type": "WebApplication",
      "@id": `${SITE_URL}/#app`,
      name: "Coolerup",
      url: `${SITE_URL}/`,
      description: SITE_DESCRIPTION,
      applicationCategory: "SocialNetworkingApplication",
      operatingSystem: "Web, Android, iOS",
      author: { "@type": "Person", name: "Drew McLawhorn", url: `${SITE_URL}/about` },
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
  ],
};
