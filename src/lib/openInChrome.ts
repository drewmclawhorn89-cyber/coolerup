import { isBlockedUrl } from "@/lib/coolerupBrowser";
import { isProxyable } from "@/lib/browserProxy";

/** Only launch validated web addresses; never allow arbitrary app intents. */
export function chromeLaunchUrl(address: string, userAgent: string): string | null {
  if (!isProxyable(address) || isBlockedUrl(address)) return null;
  const url = new URL(address);
  if (/Android/i.test(userAgent)) {
    const target = `${url.host}${url.pathname}${url.search}${url.hash}`.replace(/[;#]/g, encodeURIComponent);
    return `intent://${target}#Intent;scheme=${url.protocol.slice(0, -1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
  }
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return url.href.replace(/^https:/, "googlechromes:").replace(/^http:/, "googlechrome:");
  }
  return url.href;
}