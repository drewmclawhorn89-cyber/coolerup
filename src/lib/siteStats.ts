import { useEffect } from "react";
import type { PublicSiteStats } from "@/lib/siteStats.server";

const VISITOR_ID_KEY = "coolerup:visitor-id:v1";
const HEARTBEAT_INTERVAL_MS = 3 * 60_000;
const MIN_REPING_GAP_MS = 60_000;
const STATS_UPDATED_EVENT = "coolerup:site-stats-updated";

function createAnonymousVisitorId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, "");
  }
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateVisitorId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) return existing;
    const next = createAnonymousVisitorId();
    window.localStorage.setItem(VISITOR_ID_KEY, next);
    return next;
  } catch {
    return createAnonymousVisitorId();
  }
}

export async function pingSiteStatsHeartbeat(options?: {
  active?: boolean;
  keepalive?: boolean;
}): Promise<PublicSiteStats | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  if (import.meta.env.MODE === "test") return null;

  const visitorId = getOrCreateVisitorId();
  if (!visitorId) return null;

  const active = options?.active !== false;
  try {
    const res = await fetch("/api/site-stats", {
      method: "POST",
      keepalive: Boolean(options?.keepalive),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId, active }),
    });
    if (!res.ok) return null;
    const stats = (await res.json()) as PublicSiteStats;
    window.dispatchEvent(new CustomEvent<PublicSiteStats>(STATS_UPDATED_EVENT, { detail: stats }));
    return stats;
  } catch {
    return null;
  }
}

export async function fetchPublicSiteStats(): Promise<PublicSiteStats | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/site-stats", { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as PublicSiteStats;
  } catch {
    return null;
  }
}

export function onSiteStatsUpdated(cb: (stats: PublicSiteStats) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<PublicSiteStats | undefined>).detail;
    if (detail) cb(detail);
  };
  window.addEventListener(STATS_UPDATED_EVENT, handler);
  return () => window.removeEventListener(STATS_UPDATED_EVENT, handler);
}

/**
 * Keeps the anonymous visitor session active while a user is viewing Coolerup,
 * and marks it inactive cleanly when leaving the page.
 */
export function useSiteStatsHeartbeat(): void {
  useEffect(() => {
    if (typeof window === "undefined" || import.meta.env.MODE === "test") return;

    let lastPingAt = 0;
    const pingActive = (force = false) => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (!force && now - lastPingAt < MIN_REPING_GAP_MS) return;
      lastPingAt = now;
      void pingSiteStatsHeartbeat({ active: true });
    };

    pingActive(true);
    const timer = window.setInterval(() => pingActive(true), HEARTBEAT_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        pingActive(false);
      }
    };
    const onOnline = () => pingActive(false);
    const onPageHide = () => {
      void pingSiteStatsHeartbeat({ active: false, keepalive: true });
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);
}
