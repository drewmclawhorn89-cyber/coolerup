import { useEffect } from "react";
import {
  ensureFirebaseDb,
  getFirebaseAuth,
  handleFirestoreError,
  OperationType,
} from "@/lib/firebase";
import type { PublicSiteStats } from "@/lib/siteStats.server";

const VISITOR_ID_KEY = "coolerup:visitor-id:v1";
const RECORDED_GLOBAL_VISIT_KEY = "coolerup:global-visit-recorded:v1";
const HEARTBEAT_INTERVAL_MS = 90_000;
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

async function syncVerifiedGlobalSiteStats(stats: PublicSiteStats): Promise<void> {
  const user = getFirebaseAuth()?.currentUser;
  if (!user) return;
  const emailVerified = user.emailVerified || Boolean(user.phoneNumber);
  if (!emailVerified) return;

  const db = await ensureFirebaseDb();
  if (!db) return;

  let alreadyRecordedVisit = false;
  try {
    alreadyRecordedVisit = window.localStorage.getItem(RECORDED_GLOBAL_VISIT_KEY) === "1";
  } catch {
    alreadyRecordedVisit = false;
  }

  const docPath = "site_stats/global";
  try {
    const { doc, getDoc, setDoc, updateDoc } = await import("firebase/firestore");
    const ref = doc(db, "site_stats", "global");
    const snap = await getDoc(ref);
    const nowIso = new Date().toISOString();

    if (!snap.exists()) {
      const initialVisits = Math.min(10, Math.max(1, stats.totalPeopleVisited || 1));
      const initialActive = Math.min(50, Math.max(1, stats.activeUsersNow || 1));
      await setDoc(ref, {
        id: "global",
        total_visits: initialVisits,
        active_users_peak: initialActive,
        last_active_users: initialActive,
        updated_at: nowIso,
      });
      try {
        window.localStorage.setItem(RECORDED_GLOBAL_VISIT_KEY, "1");
      } catch {
        /* ignore */
      }
      return;
    }

    const data = snap.data() as {
      total_visits?: number;
      active_users_peak?: number;
      last_active_users?: number;
    };
    const prevVisits = typeof data.total_visits === "number" ? data.total_visits : 0;
    const prevPeak = typeof data.active_users_peak === "number" ? data.active_users_peak : 0;
    const increment = alreadyRecordedVisit ? 0 : 1;
    const nextVisits = Math.min(
      prevVisits + 25,
      Math.max(prevVisits + increment, stats.totalPeopleVisited),
    );
    const nextActive = Math.max(1, stats.activeUsersNow);
    const nextPeak = Math.min(prevPeak + 50, Math.max(prevPeak, nextActive));

    if (
      nextVisits === prevVisits &&
      nextPeak === prevPeak &&
      data.last_active_users === nextActive
    ) {
      return;
    }

    await updateDoc(ref, {
      total_visits: nextVisits,
      active_users_peak: nextPeak,
      last_active_users: nextActive,
      updated_at: nowIso,
    });
    if (!alreadyRecordedVisit) {
      try {
        window.localStorage.setItem(RECORDED_GLOBAL_VISIT_KEY, "1");
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    // Only log/report via standard helper without breaking UI rendering on transient failures.
    try {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    } catch {
      /* handled silently for background telemetry */
    }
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
    if (active) {
      void syncVerifiedGlobalSiteStats(stats);
    }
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

    const pingActive = () => {
      if (document.visibilityState === "hidden") return;
      void pingSiteStatsHeartbeat({ active: true });
    };

    pingActive();
    const timer = window.setInterval(pingActive, HEARTBEAT_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        pingActive();
      }
    };
    const onOnline = () => pingActive();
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
