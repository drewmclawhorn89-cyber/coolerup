import { useCallback, useEffect, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { PLANS } from "@/lib/plans";

/**
 * One-month free trial, on every plan.
 *
 * Each subscription plan (Plus, Pro and VIP) comes with its own free month, so
 * a viewer can try a tier before paying for it. The clock starts the moment they
 * ask for it and never restarts: once a plan's month is spent it is spent, even
 * if they sign out and back in. Trying a different plan starts that plan's own
 * month, which is why the record is keyed per plan.
 *
 * Kept out of the subscription record on purpose: a trial is not a plan, it is
 * a separate grant that answers "which plan's perks are live right now?".
 */

/** Length of every trial: one month (30 days), in milliseconds. */
export const TRIAL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Plan that the very first version of the trial belonged to. That version only
 * unlocked offline downloads, so a leftover record migrates onto the cheapest
 * offline plan rather than being thrown away.
 */
const LEGACY_PLAN_ID = "pro";

export type Trial = {
  /** the plan whose perks this month unlocks */
  planId: string;
  /** when the clock started */
  startedAt: string;
  /** when it runs out — always startedAt + TRIAL_MS */
  endsAt: string;
};

/** Fired whenever any plan's trial changes, so gates and UI re-render live. */
export const TRIAL_EVENT = "trial-change";
const EVT = TRIAL_EVENT;

const cleanHandle = (handle: string) => handle.trim();
const key = (handle: string, planId: string) => `trial:${handle}:${planId}`;
const legacyKey = (handle: string) => `trial:${handle}`;

function emitTrialChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(EVT));
  }
}

/** Candidate handle keys (exact trimmed + lowercase fallback for case-insensitive handles). */
function handleVariants(handle: string): string[] {
  const trimmed = cleanHandle(handle);
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  return lower === trimmed ? [trimmed] : [trimmed, lower];
}

/** Parse a stored record, filling in the plan id when an old record lacks one. */
function parse(raw: string | null, fallbackPlanId?: string): Trial | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Trial>;
    if (!parsed?.startedAt || !parsed?.endsAt) return null;
    const planId =
      typeof parsed.planId === "string" && parsed.planId ? parsed.planId : fallbackPlanId;
    if (!planId) return null;
    return { planId, startedAt: parsed.startedAt, endsAt: parsed.endsAt };
  } catch {
    return null;
  }
}

/** The stored trial for this account and plan, or null when there isn't one. */
export function getTrial(handle?: string | null, planId?: string | null): Trial | null {
  if (!handle || !planId || typeof window === "undefined") return null;
  const variants = handleVariants(handle);
  for (const h of variants) {
    const own = parse(localStorage.getItem(key(h, planId)), planId);
    if (own) return own;
  }
  // One-time migration: the first trial had no plan attached and unlocked
  // offline mode, so it belongs to the legacy offline plan.
  if (planId === LEGACY_PLAN_ID) {
    for (const h of variants) {
      const legacy = parse(localStorage.getItem(legacyKey(h)), LEGACY_PLAN_ID);
      if (legacy) return legacy;
    }
  }
  return null;
}

/** All trials currently running right now for this account. */
export function activeTrials(handle?: string | null, now: number = Date.now()): Trial[] {
  const list: Trial[] = [];
  for (const plan of PLANS) {
    const trial = getTrial(handle, plan.id);
    if (!trial) continue;
    const ends = new Date(trial.endsAt).getTime();
    if (Number.isNaN(ends) || ends <= now) continue;
    list.push(trial);
  }
  return list;
}

/** The trial that is running right now, if any plan's month is still live. */
export function activeTrial(handle?: string | null, now: number = Date.now()): Trial | null {
  let best: Trial | null = null;
  for (const trial of activeTrials(handle, now)) {
    if (!best || new Date(trial.endsAt).getTime() > new Date(best.endsAt).getTime()) {
      best = trial;
    }
  }
  return best;
}

/**
 * Milliseconds left on a trial, floored at zero.
 *
 * Pass a plan id to measure that plan's trial; leave it out to measure
 * whichever trial is currently running.
 */
export function trialRemainingMs(
  handle?: string | null,
  planId?: string | null,
  now: number = Date.now(),
): number {
  const trial = planId ? getTrial(handle, planId) : activeTrial(handle, now);
  if (!trial) return 0;
  const ends = new Date(trial.endsAt).getTime();
  if (Number.isNaN(ends)) return 0;
  return Math.max(0, ends - now);
}

/** True while the trial is still running. */
export function isTrialActive(
  handle?: string | null,
  planId?: string | null,
  now: number = Date.now(),
): boolean {
  return trialRemainingMs(handle, planId, now) > 0;
}

/**
 * True once they have spent a trial, running or not.
 *
 * Pass a plan id to ask about that plan's trial; leave it out to ask whether
 * any plan's trial has been spent.
 */
export function hasUsedTrial(handle?: string | null, planId?: string | null): boolean {
  if (!handle) return false;
  if (planId) return getTrial(handle, planId) !== null;
  return PLANS.some((plan) => getTrial(handle, plan.id) !== null);
}

/** Collect every stored trial record for this handle so it can follow them across devices. */
function collectAllTrials(handle: string): Record<string, Trial> {
  const out: Record<string, Trial> = {};
  for (const plan of PLANS) {
    const t = getTrial(handle, plan.id);
    if (t) out[plan.id] = t;
  }
  return out;
}

/** Best-effort account sync so free trials survive switching devices or clearing local cache. */
function persistTrialsToAccount(handle: string): void {
  try {
    const auth = supabase?.auth as
      | {
          getUser?: () => Promise<{ data?: { user?: { id?: string } | null } }>;
          updateUser?: (attrs: { data: Record<string, unknown> }) => Promise<unknown>;
        }
      | undefined;
    if (!auth?.getUser || !auth?.updateUser) return;
    const trials = collectAllTrials(handle);
    void auth
      .getUser()
      .then((res) => {
        if (!res?.data?.user?.id) return;
        return auth.updateUser?.({ data: { coolerup_trials: trials } });
      })
      .catch(() => {
        /* non-fatal: localStorage copy is already live */
      });
  } catch {
    /* ignore in offline/mocked environments */
  }
}

/**
 * Hydrate trials stored on the signed-in user's account metadata into local storage
 * without ever overwriting an already-recorded local trial.
 */
export function syncTrialsFromAccount(
  handle?: string | null,
  userMetadata?: Record<string, unknown> | null,
): void {
  if (!handle || !userMetadata || typeof window === "undefined") return;
  const raw = userMetadata["coolerup_trials"];
  if (!raw || typeof raw !== "object") return;
  const normalized = cleanHandle(handle);
  if (!normalized) return;

  let changed = false;
  for (const plan of PLANS) {
    const candidate = (raw as Record<string, unknown>)[plan.id];
    if (!candidate || typeof candidate !== "object") continue;
    const c = candidate as Partial<Trial>;
    if (typeof c.startedAt !== "string" || typeof c.endsAt !== "string") continue;
    if (getTrial(normalized, plan.id)) continue;
    const trial: Trial = { planId: plan.id, startedAt: c.startedAt, endsAt: c.endsAt };
    try {
      localStorage.setItem(key(normalized, plan.id), JSON.stringify(trial));
      changed = true;
    } catch {
      /* ignore */
    }
  }
  if (changed) emitTrialChange();
}

/** Remove device-only trial copies once the authoritative account trial state changes. */
export function clearLocalTrialCache(handle?: string | null): void {
  if (!handle || typeof window === "undefined") return;
  try {
    for (const variant of handleVariants(handle)) {
      localStorage.removeItem(legacyKey(variant));
      for (const plan of PLANS) localStorage.removeItem(key(variant, plan.id));
    }
  } catch {
    /* private mode / quota */
  }
  emitTrialChange();
}

/** Cache the server-owned trial window without extending or restarting it. */
export function saveAccountTrial(handle: string, trial: Trial): Trial | null {
  const canonical = cleanHandle(handle).toLowerCase();
  if (!canonical || !PLANS.some((plan) => plan.id === trial.planId)) return null;
  if (Number.isNaN(Date.parse(trial.startedAt)) || Number.isNaN(Date.parse(trial.endsAt))) {
    return null;
  }
  const normalized: Trial = {
    planId: trial.planId,
    startedAt: trial.startedAt,
    endsAt: trial.endsAt,
  };
  try {
    localStorage.setItem(key(canonical, trial.planId), JSON.stringify(normalized));
  } catch {
    return null;
  }
  emitTrialChange();
  return normalized;
}

/**
 * Start the clock for one plan. Returns the trial that is now in force.
 *
 * Idempotent per plan: calling it again returns the original window instead of
 * handing out a second month, so a double tap can't extend the trial.
 */
export function startTrial(handle?: string | null, planId?: string | null): Trial | null {
  if (!handle || !planId || typeof window === "undefined") return null;
  const raw = cleanHandle(handle);
  const canonical = raw.toLowerCase();
  if (!canonical) return null;

  const existing = getTrial(raw, planId);
  if (existing) return existing;

  const now = Date.now();
  const trial: Trial = {
    planId,
    startedAt: new Date(now).toISOString(),
    endsAt: new Date(now + TRIAL_MS).toISOString(),
  };
  try {
    localStorage.setItem(key(canonical, planId), JSON.stringify(trial));
  } catch {
    return null;
  }
  emitTrialChange();
  persistTrialsToAccount(canonical);
  return trial;
}

/** Formats remaining trial time (`30d`, `29d 23h`, `2h 15m`, or `59:59`). */
export function formatTrialRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  if (total >= 86400) {
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (total >= 3600) {
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return `${hours}h ${minutes}m`;
  }
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Live trial state for one account.
 *
 * Pass a plan id to follow that plan's month (and have `start()` begin it).
 * Leave it out to follow whichever trial is currently running.
 *
 * Ticks once a second so a countdown can render and so every gate that reads
 * `hasOfflineAccess` re-renders the moment the trial runs out.
 */
export function useTrial(handle?: string | null, planId?: string | null) {
  const [remainingMs, setRemainingMs] = useState(() => trialRemainingMs(handle, planId));
  const [trial, setTrial] = useState(() =>
    planId ? getTrial(handle, planId) : activeTrial(handle),
  );

  useEffect(() => {
    const sync = () => {
      setRemainingMs(trialRemainingMs(handle, planId));
      setTrial(planId ? getTrial(handle, planId) : activeTrial(handle));
    };
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    const id = window.setInterval(sync, 1000);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
      window.clearInterval(id);
    };
  }, [handle, planId]);

  const start = useCallback(
    (id?: string) => {
      const target = id ?? planId;
      if (!target) return null;
      const started = startTrial(handle, target);
      setRemainingMs(trialRemainingMs(handle, target));
      setTrial(getTrial(handle, target));
      return started;
    },
    [handle, planId],
  );

  return {
    /** True while the trial is running. */
    active: remainingMs > 0,
    remainingMs,
    /** True once the trial has been spent, running or not. */
    used: planId ? hasUsedTrial(handle, planId) : hasUsedTrial(handle),
    /** Formatted countdown label. */
    label: formatTrialRemaining(remainingMs),
    /** Plan the tracked trial belongs to, if any. */
    planId: trial?.planId ?? planId ?? null,
    start,
  };
}
