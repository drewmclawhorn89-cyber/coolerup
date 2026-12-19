/**
 * Account-backed subscriptions.
 *
 * Syncs subscription rows from `public.user_subscriptions` (plus active gift/promo
 * code grants from `my_code_subscriptions`) and caches the latest row per handle
 * in `localStorage` so synchronous reads work offline and across renders.
 */
import { supabase } from "@/integrations/supabase/client";
import { isQualityPlanId } from "@/lib/plans";
import { clearLocalTrialCache, saveAccountTrial } from "@/lib/trial";

export type AccountSubscriptionStatus = "active" | "pending" | "cancelled" | "expired" | "trialing";

export type AccountSubscriptionRow = {
  id: string;
  user_id: string;
  plan_id: string;
  plan_name: string | null;
  status: AccountSubscriptionStatus;
  started_at: string;
  expires_at: string | null;
  auto_renew: boolean;
  billing_interval?: "monthly" | "yearly";
  source?: string | null;
  created_at: string;
  updated_at: string;
};

export type AccountSubscriptionInput = {
  planId: string;
  planName?: string | null;
  status: AccountSubscriptionStatus;
  startedAt: string;
  expiresAt?: string | null;
  autoRenew?: boolean;
  billing?: "monthly" | "yearly";
  source?: string | null;
};

/** Fired whenever the cached account subscription changes. */
export const ACCOUNT_SUBSCRIPTION_EVENT = "account-subscription-change";

const CACHE_PREFIX = "acct-sub:";
const QUALITY_CACHE_PREFIX = "acct-quality-sub:";
const cacheKey = (handle: string) => `${CACHE_PREFIX}${handle}`;
const qualityCacheKey = (handle: string) => `${QUALITY_CACHE_PREFIX}${handle}`;

/* -------------------------------------------------------------------------- */
/*  Supabase plumbing                                                         */
/* -------------------------------------------------------------------------- */

type DbResult = { data: unknown; error: { message?: string } | null };

type DbBuilder = {
  select: (columns?: string) => DbBuilder;
  eq: (column: string, value: unknown) => DbBuilder;
  neq: (column: string, value: unknown) => DbBuilder;
  upsert: (values: Record<string, unknown>, opts?: { onConflict?: string }) => DbBuilder;
  update: (values: Record<string, unknown>) => DbBuilder;
  then: (
    onFulfilled?: ((value: DbResult) => unknown) | null,
    onRejected?: ((reason: unknown) => unknown) | null,
  ) => Promise<unknown>;
};

type DbClient = {
  from?: (table: string) => DbBuilder;
  rpc?: (fn: string, params?: Record<string, unknown>) => Promise<DbResult>;
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> };
};

const db = supabase as unknown as DbClient;

async function currentUserId(): Promise<string | null> {
  try {
    const { data } = await db.auth.getUser();
    return data?.user?.id ?? null;
  } catch {
    return null;
  }
}

function emit(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ACCOUNT_SUBSCRIPTION_EVENT));
  }
}

/* -------------------------------------------------------------------------- */
/*  Row helpers                                                               */
/* -------------------------------------------------------------------------- */

function parseStatus(raw: unknown): AccountSubscriptionStatus {
  if (
    raw === "active" ||
    raw === "pending" ||
    raw === "cancelled" ||
    raw === "expired" ||
    raw === "trialing"
  ) {
    return raw;
  }
  if (raw === "canceled") return "cancelled";
  return "expired";
}

function isExpiredPeriod(status: AccountSubscriptionStatus, expiresAt: string | null): boolean {
  if (status !== "active" && status !== "trialing") return false;
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  return !Number.isNaN(ms) && ms <= Date.now();
}

function normalizeRowStatus(
  status: AccountSubscriptionStatus,
  expiresAt: string | null,
): AccountSubscriptionStatus {
  return isExpiredPeriod(status, expiresAt) ? "expired" : status;
}

function toRow(value: unknown): AccountSubscriptionRow | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  const planId = r["plan_id"];
  const userId = r["user_id"];
  if (typeof planId !== "string" || !planId) return null;
  if (typeof userId !== "string" || !userId) return null;
  const expiresAt = (r["expires_at"] as string | null | undefined) ?? null;
  const status = normalizeRowStatus(parseStatus(r["status"]), expiresAt);
  return {
    id: String(r["id"] ?? `${userId}:${planId}`),
    user_id: userId,
    plan_id: planId,
    plan_name: (r["plan_name"] as string | null | undefined) ?? null,
    status,
    started_at: String(r["started_at"] ?? new Date().toISOString()),
    expires_at: expiresAt,
    auto_renew: status === "active" ? Boolean(r["auto_renew"] ?? false) : false,
    billing_interval: r["billing_interval"] === "yearly" ? "yearly" : "monthly",
    ...(typeof r["source"] === "string" ? { source: r["source"] } : {}),
    created_at: String(r["created_at"] ?? new Date().toISOString()),
    updated_at: String(r["updated_at"] ?? new Date().toISOString()),
  };
}

function mapCodePlanToAppPlanId(plan: unknown): string {
  switch (String(plan ?? "").toLowerCase()) {
    case "basic":
      return "plus";
    case "pro":
      return "pro";
    case "premium":
      return "vip";
    default:
      return "plus";
  }
}

function toTrialRows(
  userId: string,
  raw: unknown,
  handle?: string | null,
): AccountSubscriptionRow[] {
  if (!Array.isArray(raw)) return [];
  // A successful account read replaces device-only trials, including expired
  // trials from the global reset, so an old local copy cannot unlock a plan.
  if (handle) clearLocalTrialCache(handle);
  const rows: AccountSubscriptionRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const planId = typeof entry["plan_id"] === "string" ? entry["plan_id"] : "";
    const startedAt = typeof entry["started_at"] === "string" ? entry["started_at"] : "";
    const endsAt = typeof entry["expires_at"] === "string" ? entry["expires_at"] : "";
    if (!planId || !startedAt || !endsAt) continue;
    if (handle) saveAccountTrial(handle, { planId, startedAt, endsAt });
    const endMs = Date.parse(endsAt);
    if (Number.isNaN(endMs) || endMs <= Date.now()) continue;
    const updatedAt = typeof entry["updated_at"] === "string" ? entry["updated_at"] : startedAt;
    rows.push({
      id: `trial:${userId}:${planId}`,
      user_id: userId,
      plan_id: planId,
      plan_name: `${planId.toUpperCase()} free trial`,
      status: "trialing",
      started_at: startedAt,
      expires_at: endsAt,
      auto_renew: false,
      created_at: startedAt,
      updated_at: updatedAt,
    });
  }
  return rows;
}

function toCodeRows(userId: string, raw: unknown): AccountSubscriptionRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: AccountSubscriptionRow[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const code = typeof entry["code"] === "string" ? entry["code"] : "";
    const endsAt = typeof entry["ends_at"] === "string" ? entry["ends_at"] : null;
    const redeemedAt =
      typeof entry["redeemed_at"] === "string" ? entry["redeemed_at"] : new Date().toISOString();
    if (!code || !endsAt) continue;
    const endMs = Date.parse(endsAt);
    if (Number.isNaN(endMs) || endMs <= Date.now()) continue;
    const planId = mapCodePlanToAppPlanId(entry["plan"]);
    rows.push({
      id: `code:${userId}:${code}`,
      user_id: userId,
      plan_id: planId,
      plan_name: `Code:${code}`,
      status: "active",
      started_at: redeemedAt,
      expires_at: endsAt,
      auto_renew: false,
      created_at: redeemedAt,
      updated_at: redeemedAt,
    });
  }
  return rows;
}

/** Active beats pending beats cancelled beats expired; newest wins ties. */
function rank(status: AccountSubscriptionStatus): number {
  if (status === "active" || status === "trialing") return 3;
  if (status === "pending") return 2;
  if (status === "cancelled") return 1;
  return 0;
}

function choose(rows: AccountSubscriptionRow[]): AccountSubscriptionRow | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    const byStatus = rank(b.status) - rank(a.status);
    if (byStatus !== 0) return byStatus;
    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  })[0]!;
}

/* -------------------------------------------------------------------------- */
/*  Cache (localStorage)                                                      */
/* -------------------------------------------------------------------------- */

export function cachedAccountSubscription(handle?: string | null): AccountSubscriptionRow | null {
  if (!handle || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(cacheKey(handle));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccountSubscriptionRow;
    const normalizedStatus = normalizeRowStatus(
      parseStatus(parsed.status),
      parsed.expires_at ?? null,
    );
    if (normalizedStatus !== parsed.status) {
      return { ...parsed, status: normalizedStatus, auto_renew: false };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedAccountSubscription(
  handle: string,
  input: AccountSubscriptionInput,
): AccountSubscriptionRow {
  const existing = cachedAccountSubscription(handle);
  const now = new Date().toISOString();
  const status = normalizeRowStatus(input.status, input.expiresAt ?? null);
  const row: AccountSubscriptionRow = {
    id: existing?.id ?? `local:${handle}:${input.planId}`,
    user_id: existing?.user_id ?? "",
    plan_id: input.planId,
    plan_name: input.planName ?? null,
    status,
    started_at: input.startedAt,
    expires_at: input.expiresAt ?? null,
    auto_renew: status === "active" ? (input.autoRenew ?? false) : false,
    billing_interval: input.billing ?? "monthly",
    ...(typeof input.source === "string" ? { source: input.source } : {}),
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(cacheKey(handle), JSON.stringify(row));
    } catch {
      /* private mode / quota */
    }
  }
  emit();
  return row;
}

export function clearCachedAccountSubscription(handle?: string | null): void {
  if (!handle || typeof window === "undefined") return;
  try {
    localStorage.removeItem(cacheKey(handle));
  } catch {
    /* ignore */
  }
  emit();
}

export function cachedQualityAccountSubscription(
  handle?: string | null,
): AccountSubscriptionRow | null {
  if (!handle || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(qualityCacheKey(handle));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AccountSubscriptionRow;
    const normalizedStatus = normalizeRowStatus(
      parseStatus(parsed.status),
      parsed.expires_at ?? null,
    );
    if (normalizedStatus !== parsed.status) {
      return { ...parsed, status: normalizedStatus, auto_renew: false };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedQualityAccountSubscription(
  handle: string,
  input: AccountSubscriptionInput,
): AccountSubscriptionRow {
  const existing = cachedQualityAccountSubscription(handle);
  const now = new Date().toISOString();
  const status = normalizeRowStatus(input.status, input.expiresAt ?? null);
  const row: AccountSubscriptionRow = {
    id: existing?.id ?? `local:${handle}:${input.planId}`,
    user_id: existing?.user_id ?? "",
    plan_id: input.planId,
    plan_name: input.planName ?? null,
    status,
    started_at: input.startedAt,
    expires_at: input.expiresAt ?? null,
    auto_renew: status === "active" ? (input.autoRenew ?? false) : false,
    billing_interval: input.billing ?? "monthly",
    ...(typeof input.source === "string" ? { source: input.source } : {}),
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(qualityCacheKey(handle), JSON.stringify(row));
    } catch {
      /* private mode / quota */
    }
  }
  emit();
  return row;
}

export function clearCachedQualityAccountSubscription(handle?: string | null): void {
  if (!handle || typeof window === "undefined") return;
  try {
    localStorage.removeItem(qualityCacheKey(handle));
  } catch {
    /* ignore */
  }
  emit();
}

export function clearAccountSubscriptionCache(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(CACHE_PREFIX) || k.startsWith(QUALITY_CACHE_PREFIX))) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
  emit();
}

/* -------------------------------------------------------------------------- */
/*  Network                                                                   */
/* -------------------------------------------------------------------------- */

export async function loadAccountSubscription(
  userId: string,
  handle?: string | null,
): Promise<AccountSubscriptionRow | null> {
  try {
    const subPromise = db.from
      ? db.from("user_subscriptions").select("*").eq("user_id", userId)
      : Promise.resolve<DbResult>({ data: null, error: { message: "unavailable" } });

    // Supabase RPC builders are thenable, but they are not native Promises and
    // do not expose `.catch()`. Wrap before catching so a missing code grant
    // cannot abort the user_subscriptions read (and lock VIP calls by mistake).
    const codePromise =
      typeof db.rpc === "function"
        ? Promise.resolve(db.rpc("my_code_subscriptions")).catch(() => ({
            data: null,
            error: { message: "rpc unavailable" },
          }))
        : Promise.resolve<DbResult>({ data: null, error: null });

    const trialPromise = db.from
      ? db.from("subscription_trials").select("*").eq("user_id", userId)
      : Promise.resolve<DbResult>({ data: null, error: { message: "unavailable" } });

    const [subRes, codeRes, trialRes] = await Promise.all([subPromise, codePromise, trialPromise]);
    const subOk = !subRes.error;
    const trialOk = !trialRes.error;
    const codeRows = !codeRes.error ? toCodeRows(userId, codeRes.data) : [];
    const trialRows = trialOk ? toTrialRows(userId, trialRes.data, handle) : [];

    if (!subOk && codeRows.length === 0 && trialRows.length === 0) {
      return cachedAccountSubscription(handle);
    }

    const dbRows =
      subOk && Array.isArray(subRes.data)
        ? subRes.data.map(toRow).filter((row): row is AccountSubscriptionRow => row !== null)
        : [];

    const allRows = [...dbRows, ...codeRows, ...trialRows];
    const baseRows = allRows.filter((r) => !isQualityPlanId(r.plan_id));
    const qualityRows = allRows.filter((r) => isQualityPlanId(r.plan_id));

    const row = choose(baseRows);
    const qualityRow = choose(qualityRows);
    if (
      handle &&
      typeof window !== "undefined" &&
      (subOk || trialOk || row !== null || qualityRow !== null)
    ) {
      try {
        if (row) localStorage.setItem(cacheKey(handle), JSON.stringify(row));
        else localStorage.removeItem(cacheKey(handle));

        if (subOk) {
          if (qualityRow) localStorage.setItem(qualityCacheKey(handle), JSON.stringify(qualityRow));
          else localStorage.removeItem(qualityCacheKey(handle));
        }

        // `sub:` is only a pre-sync fallback. Once every account source says
        // there is no plan, remove it so a stale device grant cannot reappear.
        if (!row && subOk && trialOk && !codeRes.error) {
          for (const variant of new Set([handle, handle.toLowerCase()])) {
            localStorage.removeItem(`sub:${variant}`);
          }
        }
        if (!qualityRow && subOk) {
          for (const variant of new Set([handle, handle.toLowerCase()])) {
            localStorage.removeItem(`quality-sub:${variant}`);
          }
        }
      } catch {
        /* ignore */
      }
      emit();
    }
    return row;
  } catch {
    return cachedAccountSubscription(handle);
  }
}

export async function refreshAccountSubscription(
  handle?: string | null,
): Promise<AccountSubscriptionRow | null> {
  const userId = await currentUserId();
  if (!userId) return cachedAccountSubscription(handle);
  return loadAccountSubscription(userId, handle);
}

export async function persistAccountSubscriptionForHandle(
  handle: string,
  input: AccountSubscriptionInput,
): Promise<void> {
  const userId = await currentUserId();
  if (!userId || !db.from) return;

  // Client RLS intentionally blocks setting `status = 'active'` directly on
  // `user_subscriptions` (server payment endpoints and `redeem_subscription_code`
  // handle activations). Never let an expected RLS refusal erase the caller's cache.
  const now = new Date().toISOString();
  const { error: upsertError } = (await db.from("user_subscriptions").upsert(
    {
      user_id: userId,
      plan_id: input.planId,
      plan_name: input.planName ?? null,
      status: input.status,
      started_at: input.startedAt,
      expires_at: input.expiresAt ?? null,
      auto_renew: input.autoRenew ?? input.status === "active",
      billing_interval: input.billing ?? "monthly",
      updated_at: now,
    },
    { onConflict: "user_id,plan_id" },
  )) as DbResult;

  if (upsertError) {
    return;
  }

  const updateChain = db
    .from("user_subscriptions")
    .update({ status: "cancelled", auto_renew: false, updated_at: now })
    .eq("user_id", userId) as DbBuilder & {
    in?: (col: string, vals: string[]) => DbBuilder;
  };
  if (isQualityPlanId(input.planId)) {
    const sibling = input.planId === "4k" ? "8k" : "4k";
    await updateChain.eq("plan_id", sibling);
  } else if (typeof updateChain.in === "function") {
    await updateChain.in(
      "plan_id",
      ["plus", "pro", "vip"].filter((id) => id !== input.planId),
    );
  } else {
    await updateChain.neq("plan_id", input.planId);
  }

  await loadAccountSubscription(userId, handle);
}

export async function cancelAccountSubscriptionForHandle(
  handle: string,
  planId?: string,
): Promise<void> {
  const userId = await currentUserId();
  if (isQualityPlanId(planId)) {
    clearCachedQualityAccountSubscription(handle);
  } else {
    clearCachedAccountSubscription(handle);
  }
  if (!userId) return;

  try {
    const { cancelAppSubscription } = await import("@/lib/payments.functions");
    const res = await cancelAppSubscription({ data: planId ? { planId } : {} });
    if (res.ok) {
      await loadAccountSubscription(userId, handle);
      return;
    }
  } catch {
    /* Fall back to direct RLS-permitted cancel update below (e.g. offline/mocked) */
  }

  if (!db.from) return;
  const now = new Date().toISOString();
  let query = db
    .from("user_subscriptions")
    .update({ status: "cancelled", auto_renew: false, updated_at: now })
    .eq("user_id", userId);
  if (planId) query = query.eq("plan_id", planId);
  await query;
}
