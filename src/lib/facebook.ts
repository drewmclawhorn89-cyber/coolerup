/**
 * Facebook videos are played ONLY through Facebook's official embed player.
 * We never download, proxy or re-upload the media; we just keep the link.
 */
const FB_HOSTS = [
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "mbasic.facebook.com",
  "touch.facebook.com",
  "fb.com",
  "www.fb.com",
  "fb.watch",
];
/** Query params that identify the content; everything else (tracking) is dropped. */
const KEEP_PARAMS = ["v", "story_fbid", "id", "fbid", "set"];

/**
 * Accept any facebook.com / fb.watch link (video, reel, watch, share/v, share/r,
 * posts, ...) and return a clean https URL, or null if it isn't a Facebook link.
 * Surrounding text is tolerated, so pasting "check this out https://fb.watch/x" works.
 */
export function normalizeFacebookVideoUrl(input: string): string | null {
  const found = /https?:\/\/[^\s<>"']+/i.exec(input.trim());
  const raw = found
    ? found[0]
    : input
        .trim()
        .replace(
          /^(?=(www\.|m\.|web\.|mbasic\.|touch\.)?facebook\.com|(www\.)?fb\.com|fb\.watch)/i,
          "https://",
        );
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase();
    if (!FB_HOSTS.includes(host)) return null;
    if (url.pathname.replace(/\//g, "") === "") return null;
    const base = host === "fb.watch" ? "fb.watch" : "www.facebook.com";
    const clean = new URL(`https://${base}${url.pathname}`);
    for (const key of KEEP_PARAMS) {
      const val = url.searchParams.get(key);
      if (val) clean.searchParams.set(key, val);
    }
    return clean.toString();
  } catch {
    return null;
  }
}

/**
 * Strictly extract a Facebook video, reel, watch, or share video URL for Full Videos.
 * Rejects bare profiles/pages that have no video/reel/watch/share/post path or query id.
 */
export function extractFacebookVideoUrl(input: string): string | null {
  const clean = normalizeFacebookVideoUrl(input);
  if (!clean) return null;
  try {
    const u = new URL(clean);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host === "fb.watch") {
      return path.replace(/\//g, "").length > 0 ? clean : null;
    }
    if (u.searchParams.has("v") || u.searchParams.has("story_fbid") || u.searchParams.has("fbid")) {
      return clean;
    }
    if (
      /\/videos\/[^/]+/.test(path) ||
      /\/reel\/[^/]+/.test(path) ||
      /\/reels\/[^/]+/.test(path) ||
      /\/share\/[vr]\/[^/]+/.test(path) ||
      /\/posts\/[^/]+/.test(path) ||
      /\/watch\/[^/]+/.test(path) ||
      /^\/video\.php$/i.test(path) ||
      /^\/permalink\.php$/i.test(path)
    ) {
      return clean;
    }
    return null;
  } catch {
    return null;
  }
}

export function isFacebookVideoUrl(input: string | null | undefined): boolean {
  if (!input) return false;
  return extractFacebookVideoUrl(input) !== null;
}

/** Pull a readable video/reel/share identifier from a normalized Facebook video URL. */
export function extractFacebookVideoId(rawUrl: string): string | null {
  const clean = normalizeFacebookVideoUrl(rawUrl);
  if (!clean) return null;
  try {
    const u = new URL(clean);
    const v =
      u.searchParams.get("v") || u.searchParams.get("fbid") || u.searchParams.get("story_fbid");
    if (v && /^[A-Za-z0-9_-]{1,64}$/.test(v)) return v;
    if (u.hostname.toLowerCase() === "fb.watch") {
      const slug = u.pathname.split("/").filter(Boolean)[0];
      return slug && /^[A-Za-z0-9_-]{1,64}$/.test(slug) ? slug : null;
    }
    const match = /\/(?:videos|reel|reels|share\/[vr]|posts)\/([A-Za-z0-9_-]{1,64})/.exec(
      u.pathname,
    );
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;|&#x0*27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

function readMetaContent(html: string, attrName: string, attrValue: string): string | null {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`, "i"),
  ];
  for (const re of patterns) {
    const match = re.exec(html);
    if (match?.[1]) return decodeHtmlEntities(match[1]).trim();
  }
  return null;
}

/** Parse video duration (in seconds) from a Facebook watch/reel HTML response. */
export function parseFacebookDuration(html: string): number | null {
  if (!html) return null;
  const ogDuration = readMetaContent(html, "property", "og:video:duration");
  if (ogDuration && /^\d{1,6}$/.test(ogDuration)) {
    const sec = Number(ogDuration);
    if (sec > 0) return sec;
  }
  const secMatch = /"(?:duration_in_sec|length_in_second)"\s*:\s*(\d{1,6})/.exec(html);
  if (secMatch?.[1]) {
    const sec = Number(secMatch[1]);
    if (sec > 0) return sec;
  }
  const msMatch = /"playable_duration_in_ms"\s*:\s*(\d{1,10})/.exec(html);
  if (msMatch?.[1]) {
    const sec = Math.round(Number(msMatch[1]) / 1000);
    if (sec > 0) return sec;
  }
  return null;
}

const GENERIC_FACEBOOK_TITLES = new Set([
  "facebook",
  "log in or sign up to view",
  "log into facebook",
  "log in to facebook",
  "watch",
  "reels",
  "error",
  "page not found",
]);

/** Best-effort title, thumbnail, duration, and canonical URL extraction from Facebook HTML. */
export function parseFacebookMetadata(html: string): {
  title: string | null;
  thumbnailUrl: string | null;
  duration: number | null;
  canonicalUrl: string | null;
} {
  if (!html) {
    return { title: null, thumbnailUrl: null, duration: null, canonicalUrl: null };
  }
  const rawTitle =
    readMetaContent(html, "property", "og:title") ??
    readMetaContent(html, "name", "twitter:title") ??
    (() => {
      const m = /<title[^>]*>([^<]+)<\/title>/i.exec(html);
      return m?.[1] ? decodeHtmlEntities(m[1]).trim() : null;
    })();

  let title: string | null = null;
  if (rawTitle) {
    const cleaned = rawTitle
      .replace(/\s*[|\-–]\s*Facebook\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned && !GENERIC_FACEBOOK_TITLES.has(cleaned.toLowerCase())) {
      title = cleaned.slice(0, 500);
    }
  }

  const rawThumb =
    readMetaContent(html, "property", "og:image") ?? readMetaContent(html, "name", "twitter:image");
  let thumbnailUrl: string | null = null;
  if (rawThumb) {
    try {
      const thumbUrl = new URL(rawThumb);
      if (thumbUrl.protocol === "https:" || thumbUrl.protocol === "http:") {
        thumbnailUrl = thumbUrl.toString();
      }
    } catch {
      thumbnailUrl = null;
    }
  }

  const rawCanonical = extractFacebookCanonical(html);
  const canonicalUrl = rawCanonical ? extractFacebookVideoUrl(rawCanonical) : null;

  return {
    title,
    thumbnailUrl,
    duration: parseFacebookDuration(html),
    canonicalUrl,
  };
}

export function buildFacebookEmbedUrl(videoUrl: string, width = 560): string {
  const safe = normalizeFacebookVideoUrl(videoUrl);
  const target = safe ?? "https://www.facebook.com/";
  return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(target)}&show_text=false&width=${width}`;
}

/** True for links Facebook only knows how to resolve server-side (short / share links). */
export function needsFacebookResolve(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "fb.watch" || /^\/share\//.test(u.pathname);
  } catch {
    return false;
  }
}

/** Facebook bounces logged-out visitors to /login/?next=<real url>; recover the real url. */
export function unwrapFacebookLoginRedirect(location: string): string {
  let current = location;
  for (let i = 0; i < 5; i++) {
    try {
      const u = new URL(current);
      if (!/^\/login/.test(u.pathname)) return current;
      const next = u.searchParams.get("next");
      if (!next) return current;
      current = next;
    } catch {
      return current;
    }
  }
  return current;
}

/** Pull the canonical video url out of a Facebook page's og:url / canonical tag. */
export function extractFacebookCanonical(html: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:url["']/i,
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m?.[1]) return m[1].replace(/&/g, "&");
  }
  return null;
}

export const FACEBOOK_HOME_URL = "https://m.facebook.com/";
export const FACEBOOK_WATCH_URL = "https://m.facebook.com/watch/";
export const FACEBOOK_REELS_URL = "https://m.facebook.com/reel/";
export const FACEBOOK_DESKTOP_HOME_URL = "https://www.facebook.com/";

/** Swap between mobile (`m.facebook.com`) and desktop (`www.facebook.com`) while preserving path & query. */
export function setFacebookHostMode(url: string, mobile: boolean): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith("facebook.com"))
      return mobile ? FACEBOOK_HOME_URL : FACEBOOK_DESKTOP_HOME_URL;
    parsed.hostname = mobile ? "m.facebook.com" : "www.facebook.com";
    return parsed.toString();
  } catch {
    return mobile ? FACEBOOK_HOME_URL : FACEBOOK_DESKTOP_HOME_URL;
  }
}

export function isMobileFacebookUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "m.facebook.com" || host === "mbasic.facebook.com" || host === "touch.facebook.com"
    );
  } catch {
    return true;
  }
}

/** Turn user input in the Facebook tab bar into an in-app Facebook URL (link or Facebook search). */
export function resolveFacebookBarInput(input: string, mobile = true): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const videoOrPost = normalizeFacebookVideoUrl(trimmed);
  if (videoOrPost) {
    return setFacebookHostMode(videoOrPost, mobile);
  }
  const baseHost = mobile ? "m.facebook.com" : "www.facebook.com";
  try {
    const maybeUrl = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : /^(?:www\.|m\.|web\.|mbasic\.)?facebook\.com(?:\/|$)/i.test(trimmed)
        ? new URL(`https://${trimmed}`)
        : null;
    if (
      maybeUrl &&
      (maybeUrl.hostname.toLowerCase().endsWith("facebook.com") ||
        maybeUrl.hostname.toLowerCase() === "fb.watch")
    ) {
      return maybeUrl.toString();
    }
  } catch {
    // Fall through to search URL
  }
  return `https://${baseHost}/search/top/?q=${encodeURIComponent(trimmed)}`;
}

export function formatFacebookDisplayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path =
      parsed.pathname === "/" && !parsed.search ? "" : `${parsed.pathname}${parsed.search}`;
    return `${parsed.hostname}${path}`;
  } catch {
    return url;
  }
}
