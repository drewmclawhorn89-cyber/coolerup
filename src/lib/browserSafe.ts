/**
 * Cross-device browser compatibility helpers.
 *
 * Keeps uploads, session/device IDs, storage access, and clipboard copy working
 * across older iOS/Android WebViews, non-HTTPS LAN URLs (where `crypto.randomUUID`
 * and `navigator.clipboard` are restricted), and private browsing modes where
 * `localStorage` / `sessionStorage` throw `SecurityError` or `QuotaExceededError`.
 */

let memoryDeviceIdFallback: string | null = null;

/** RFC 4122 v4 UUID generator safe on non-HTTPS origins and older browsers. */
export function safeRandomUUID(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") {
    try {
      return c.randomUUID();
    } catch {
      /* fall through */
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    try {
      c.getRandomValues(bytes);
    } catch {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getStorage(kind: "local" | "session"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function safeStorageGet(key: string, kind: "local" | "session" = "local"): string | null {
  try {
    return getStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function safeStorageSet(
  key: string,
  value: string,
  kind: "local" | "session" = "local",
): void {
  try {
    getStorage(kind)?.setItem(key, value);
  } catch {
    /* private mode / quota exceeded */
  }
}

export function getOrCreateMemoryDeviceId(): string {
  if (!memoryDeviceIdFallback) {
    memoryDeviceIdFallback = safeRandomUUID();
  }
  return memoryDeviceIdFallback;
}

/**
 * Copy text to clipboard across modern HTTPS browsers, older mobile browsers,
 * and non-HTTPS LAN origins where `navigator.clipboard` is missing or throws.
 */
export async function safeCopyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fall through to textarea fallback */
    }
  }
  if (typeof document === "undefined" || !document.body) return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
