import { useEffect, useState } from "react";

import {
  ALL_PLANS,
  LIFETIME_PLAN,
  PLAN_FOLLOWER_REQUIREMENTS,
  PLANS,
  aiCallPlan,
  backgroundPlayPlan,
  formatPlanPrice,
  isQualityPlanId,
  meetsPlanFollowerRequirement,
  musicOfflinePlan,
  offlinePlan,
  planById,
  planIncludesAiCall,
  planIncludesBackgroundPlay,
  planIncludesMusicOffline,
  planIncludesOffline,
  planPriceCents,
  qualityPlanId,
  requiredFollowersForPlan,
  type Plan,
  type QualityPlanId,
} from "@/lib/plans";
import {
  TRIAL_EVENT,
  activeTrial,
  activeTrials,
  clearLocalTrialCache,
  hasUsedTrial,
  isTrialActive,
} from "@/lib/trial";
import * as accountSubs from "@/lib/accountSubscriptions";
import {
  ACCOUNT_SUBSCRIPTION_EVENT,
  cachedAccountSubscription,
  cancelAccountSubscriptionForHandle,
  clearCachedAccountSubscription,
  persistAccountSubscriptionForHandle,
  refreshAccountSubscription,
  setCachedAccountSubscription,
  type AccountSubscriptionInput,
  type AccountSubscriptionRow,
} from "@/lib/accountSubscriptions";
import {
  LIFETIME_EVENT,
  cachedLifetime,
  isLifetimeActive,
  isLifetimeRevoked,
  refreshLifetime,
} from "@/lib/subscription";

export type { Plan, QualityPlanId };
export {
  ALL_PLANS,
  LIFETIME_PLAN,
  PLAN_FOLLOWER_REQUIREMENTS,
  PLANS,
  isQualityPlanId,
  planById,
  planIncludesAiCall,
  planIncludesBackgroundPlay,
  planIncludesMusicOffline,
  planIncludesOffline,
  planPriceCents,
  qualityPlanId,
  aiCallPlan,
  backgroundPlayPlan,
  musicOfflinePlan,
  offlinePlan,
  requiredFollowersForPlan,
  meetsPlanFollowerRequirement,
  formatPlanPrice,
};

/* -------------------------------------------------------------------------- */
/*  Payment method                                                            */
/* -------------------------------------------------------------------------- */

export type CardBrand = "visa" | "mastercard" | "amex" | "discover" | "card";

/** Where the payment method came from. */
export type PaymentProvider = "card" | "googlepay" | "applepay" | "cashapp" | "paypal";

export type PaymentMethod = {
  brand: CardBrand;
  /** last four digits only — the full number is never stored */
  last4: string;
  /** 0 when the provider does not expose an expiry (Google Pay) */
  expMonth: number;
  expYear: number;
  holder: string;
  addedAt: string;
  provider?: PaymentProvider | undefined;
};

export const CARD_BRANDS: Record<Exclude<CardBrand, "card">, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
};

export function brandLabel(brand: CardBrand): string {
  return brand === "card" ? "Card" : CARD_BRANDS[brand];
}

/** Detect the network from the leading digits. */
export function detectBrand(digits: string): CardBrand {
  if (/^4/.test(digits)) return "visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "mastercard";
  if (/^3[47]/.test(digits)) return "amex";
  if (/^6(?:011|5)/.test(digits)) return "discover";
  return "card";
}

/** Luhn checksum — catches typos and made-up numbers. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function cardNumberValid(digits: string): boolean {
  const len = digits.length;
  const amex = /^3[47]/.test(digits);
  const okLen = amex ? len === 15 : len >= 13 && len <= 19;
  return okLen && luhnValid(digits);
}

export function expiryValid(month: number, year: number, now = new Date()): boolean {
  if (!Number.isInteger(month) || month < 1 || month > 12) return false;
  if (!Number.isInteger(year)) return false;
  const full = year < 100 ? 2000 + year : year;
  const end = new Date(full, month, 1); // first day of the month after expiry
  return end.getTime() > now.getTime();
}

export function cvcValid(cvc: string, brand: CardBrand): boolean {
  return brand === "amex" ? /^\d{4}$/.test(cvc) : /^\d{3,4}$/.test(cvc);
}

export type CardInput = {
  holder: string;
  number: string;
  expiry: string; // "MM/YY" or "MM/YYYY"
  cvc: string;
};

export type CardErrors = Partial<Record<keyof CardInput, string>>;

/** Validate the whole form. Returns an empty object when everything is good. */
export function validateCard(input: CardInput, now = new Date()): CardErrors {
  const errors: CardErrors = {};
  const digits = input.number.replace(/\D/g, "");
  const brand = detectBrand(digits);

  if (!input.holder.trim()) errors.holder = "Enter the name on the card";
  if (!digits) errors.number = "Enter your card number";
  else if (!cardNumberValid(digits)) errors.number = "That card number isn't valid";

  const m = input.expiry.match(/^\s*(\d{1,2})\s*\/\s*(\d{2,4})\s*$/);
  if (!input.expiry.trim()) errors.expiry = "Enter the expiry date";
  else if (!m) errors.expiry = "Use MM/YY";
  else if (!expiryValid(Number(m[1]), Number(m[2]), now)) errors.expiry = "That card has expired";

  if (!input.cvc.trim()) errors.cvc = "Enter the security code";
  else if (!cvcValid(input.cvc, brand)) errors.cvc = brand === "amex" ? "4 digits" : "3 digits";

  return errors;
}

/** Turn a validated form into the record we keep. Never keeps the full PAN. */
export function toPaymentMethod(input: CardInput): PaymentMethod {
  const digits = input.number.replace(/\D/g, "");
  const m = input.expiry.match(/^\s*(\d{1,2})\s*\/\s*(\d{2,4})\s*$/)!;
  const year = Number(m[2]);
  return {
    provider: "card",
    brand: detectBrand(digits),
    last4: digits.slice(-4),
    expMonth: Number(m[1]),
    expYear: year < 100 ? 2000 + year : year,
    holder: input.holder.trim(),
    addedAt: new Date().toISOString(),
  };
}

/** "Visa •••• 4242" / "Google Pay •••• 1234" / "Apple Pay •••• 1234" */
export function maskCard(pm: PaymentMethod): string {
  if (pm.provider === "cashapp") return "Cash App";
  if (pm.provider === "paypal") return "PayPal";
  const brand =
    pm.provider === "googlepay"
      ? "Google Pay"
      : pm.provider === "applepay"
        ? "Apple Pay"
        : brandLabel(pm.brand);
  return pm.last4 && pm.last4 !== "0000" ? `${brand} •••• ${pm.last4}` : brand;
}

/** "09/28" — blank for wallets that don't expose an expiry. */
export function formatExpiry(pm: PaymentMethod): string {
  if (!pm.expMonth) return "on file";
  return `${String(pm.expMonth).padStart(2, "0")}/${String(pm.expYear).slice(-2)}`;
}

/** Human label for the provider, used on receipts and buttons. */
export function providerLabel(pm: PaymentMethod): string {
  if (pm.provider === "googlepay") return "Google Pay";
  if (pm.provider === "applepay") return "Apple Pay";
  if (pm.provider === "cashapp") return "Cash App";
  if (pm.provider === "paypal") return "PayPal";
  return "Card";
}

/* -------------------------------------------------------------------------- */
/*  Subscription record                                                       */
/* -------------------------------------------------------------------------- */

export type SubStatus = "pending" | "active" | "expired";

export type Subscription = {
  planId: string;
  status: SubStatus;
  /** when the plan was first requested */
  startedAt: string;
  /** set once confirmed */
  paidAt: string | null;
  /** card/wallet on file */
  paymentMethod: PaymentMethod | null;
  /** Where the plan came from. Missing means a normal subscription. */
  source?: "payment" | "code" | "trial" | "free";
  /** The gift / promo code that granted this plan, when `source` is `code`. */
  code?: string | null;
  /** End of the current paid or redeemed period (ISO). */
  currentPeriodEnd?: string | null;
  billing?: "monthly" | "yearly";
  /** True for an owner-granted lifetime plan. */
  isLifetime?: boolean;
  /** Who granted it - shown as "Given by @drewmclawhorn3". */
  grantedBy?: string | null;
};

/** Fired whenever the subscription changes, so the UI can re-render. */
export const SUBSCRIPTION_EVENT = "subscription-change";
const EVT = SUBSCRIPTION_EVENT;
const key = (handle: string) => `sub:${handle}`;
const qualityKey = (handle: string) => `quality-sub:${handle}`;

function toAccountInput(sub: Subscription): AccountSubscriptionInput {
  return {
    planId: sub.planId,
    planName: planById(sub.planId)?.label ?? sub.planId,
    status: sub.status === "active" ? "active" : sub.status === "pending" ? "pending" : "expired",
    startedAt: sub.startedAt,
    expiresAt: sub.currentPeriodEnd ?? null,
    autoRenew:
      sub.status === "active" &&
      sub.source !== "code" &&
      sub.source !== "trial" &&
      sub.source !== "free" &&
      sub.billing !== "yearly",
    billing: sub.billing ?? "monthly",
    ...(sub.source === "free" ? { source: "free" } : {}),
  };
}

function isPeriodExpired(status: SubStatus, endIso?: string | null): boolean {
  if (status !== "active" || !endIso) return false;
  const ms = Date.parse(endIso);
  return !Number.isNaN(ms) && ms <= Date.now();
}

function fromAccountRow(row: AccountSubscriptionRow): Subscription {
  const rawStatus: SubStatus =
    row.status === "active" || row.status === "trialing"
      ? "active"
      : row.status === "pending"
        ? "pending"
        : "expired";
  const status: SubStatus = isPeriodExpired(rawStatus, row.expires_at) ? "expired" : rawStatus;
  const isCode = Boolean(row.plan_name?.startsWith("Code:"));
  const isAccountTrial =
    row.status === "trialing" && Boolean(row.plan_name?.endsWith("free trial"));
  const isFree = row.source === "free";
  return {
    planId: row.plan_id,
    status,
    isLifetime: false,
    startedAt: row.started_at,
    paidAt: status === "active" ? row.started_at : null,
    paymentMethod: null,
    source: isCode ? "code" : isAccountTrial ? "trial" : isFree ? "free" : "payment",
    code: isCode && row.plan_name ? row.plan_name.slice("Code:".length).trim() || null : null,
    currentPeriodEnd: row.expires_at,
    billing: row.billing_interval ?? "monthly",
  };
}

function readRaw(handle: string, storageKey = key(handle)): Subscription | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Subscription>;
    if (!parsed.planId) return null;
    const rawStatus: SubStatus = parsed.status ?? "expired";
    const status: SubStatus = isPeriodExpired(rawStatus, parsed.currentPeriodEnd)
      ? "expired"
      : rawStatus;
    return {
      planId: parsed.planId,
      status,
      startedAt: parsed.startedAt ?? new Date().toISOString(),
      paidAt: parsed.paidAt ?? null,
      paymentMethod: parsed.paymentMethod ?? null,
      ...(parsed.source ? { source: parsed.source } : {}),
      code: parsed.code ?? null,
      currentPeriodEnd: parsed.currentPeriodEnd ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * The subscription in force for this handle (device record + account sync +
 * server lifetime grants).
 */
export function getSubscription(handle?: string | null): Subscription | null {
  if (!handle || typeof window === "undefined") return null;

  const lifetime = cachedLifetime(handle);
  if (isLifetimeRevoked(lifetime)) return null;

  if (lifetime && isLifetimeActive(lifetime)) {
    return {
      planId: lifetime.plan,
      status: "active",
      startedAt: lifetime.grantedAt ?? new Date().toISOString(),
      paidAt: lifetime.grantedAt ?? null,
      paymentMethod: null,
      source: "payment",
      code: null,
      currentPeriodEnd: null,
      isLifetime: true,
      grantedBy: lifetime.grantedBy,
    };
  }

  // The account copy is the source of truth so the same plan shows on every
  // device. The device copy is only a fallback before the account syncs.
  const account = cachedAccountSubscription(handle);
  const device = readRaw(handle);
  if (account) {
    const fromAccount = fromAccountRow(account);
    // Keep the card shown on this device when it matches the account's plan.
    return device && device.planId === fromAccount.planId
      ? {
          ...fromAccount,
          paymentMethod: device.paymentMethod,
          paidAt: device.paidAt ?? fromAccount.paidAt,
        }
      : fromAccount;
  }
  return device;
}

/**
 * Standalone 4K/8K quality subscription for this handle (or lifetime All Access).
 */
export function getQualitySubscription(handle?: string | null): Subscription | null {
  if (!handle || typeof window === "undefined") return null;

  const lifetime = cachedLifetime(handle);
  if (isLifetimeRevoked(lifetime)) return null;
  if (lifetime && isLifetimeActive(lifetime) && lifetime.plan === LIFETIME_PLAN.id) {
    return {
      planId: lifetime.plan,
      status: "active",
      startedAt: lifetime.grantedAt ?? new Date().toISOString(),
      paidAt: lifetime.grantedAt ?? null,
      paymentMethod: null,
      source: "payment",
      code: null,
      currentPeriodEnd: null,
      isLifetime: true,
      grantedBy: lifetime.grantedBy,
    };
  }

  const account =
    typeof accountSubs.cachedQualityAccountSubscription === "function"
      ? accountSubs.cachedQualityAccountSubscription(handle)
      : null;
  const device = readRaw(handle, qualityKey(handle));
  if (account) {
    const fromAccount = fromAccountRow(account);
    return device && device.planId === fromAccount.planId
      ? {
          ...fromAccount,
          paymentMethod: device.paymentMethod,
          paidAt: device.paidAt ?? fromAccount.paidAt,
        }
      : fromAccount;
  }
  return device;
}

/** True when there is a usable card on file. */
export function hasPaymentMethod(handle?: string | null): boolean {
  return Boolean(
    getSubscription(handle)?.paymentMethod || getQualitySubscription(handle)?.paymentMethod,
  );
}

function write(handle: string, sub: Subscription | null, opts?: { skipServerPersist?: boolean }) {
  if (sub) {
    localStorage.setItem(key(handle), JSON.stringify(sub));
    const input = toAccountInput(sub);
    setCachedAccountSubscription(handle, input);
    if (!opts?.skipServerPersist) {
      void persistAccountSubscriptionForHandle(handle, input).catch(() => {
        /* background sync */
      });
    }
  } else {
    localStorage.removeItem(key(handle));
    clearCachedAccountSubscription(handle);
  }
  window.dispatchEvent(new Event(EVT));
}

function writeQuality(
  handle: string,
  sub: Subscription | null,
  opts?: { skipServerPersist?: boolean },
) {
  if (sub) {
    localStorage.setItem(qualityKey(handle), JSON.stringify(sub));
    const input = toAccountInput(sub);
    if (typeof accountSubs.setCachedQualityAccountSubscription === "function") {
      accountSubs.setCachedQualityAccountSubscription(handle, input);
    }
    if (!opts?.skipServerPersist) {
      void persistAccountSubscriptionForHandle(handle, input).catch(() => {
        /* background sync */
      });
    }
  } else {
    localStorage.removeItem(qualityKey(handle));
    if (typeof accountSubs.clearCachedQualityAccountSubscription === "function") {
      accountSubs.clearCachedQualityAccountSubscription(handle);
    }
  }
  window.dispatchEvent(new Event(EVT));
}

/** Sync a server-verified paid subscription onto the local device + cache. */
export function activatePaidSubscription(
  handle: string,
  opts: {
    planId: string;
    paymentMethod?: PaymentMethod | null;
    expiresAt?: string | null;
    skipServerPersist?: boolean;
    billing?: "monthly" | "yearly";
  },
) {
  const now = new Date().toISOString();
  if (isQualityPlanId(opts.planId)) {
    const existingQuality = getQualitySubscription(handle);
    writeQuality(
      handle,
      {
        planId: opts.planId,
        status: "active",
        startedAt: existingQuality?.startedAt ?? now,
        paidAt: now,
        paymentMethod: opts.paymentMethod ?? existingQuality?.paymentMethod ?? null,
        source: "payment",
        code: null,
        currentPeriodEnd: opts.expiresAt ?? null,
        billing: opts.billing ?? "monthly",
      },
      ...(opts.skipServerPersist ? [{ skipServerPersist: true }] : []),
    );
    return;
  }

  const existing = getSubscription(handle);
  write(
    handle,
    {
      planId: opts.planId,
      status: "active",
      startedAt: existing?.startedAt ?? now,
      paidAt: now,
      paymentMethod: opts.paymentMethod ?? existing?.paymentMethod ?? null,
      source: "payment",
      code: null,
      currentPeriodEnd: opts.expiresAt ?? null,
      billing: opts.billing ?? "monthly",
    },
    ...(opts.skipServerPersist ? [{ skipServerPersist: true }] : []),
  );
}

/**
 * Unlock an eligible free subscription tier after verifying its follower
 * threshold. Historical 4K/8K add-on ids are not subscription plans.
 */
export function activateFreeSubscription(
  handle: string,
  opts: {
    planId: string;
    followerCount: number;
    isAdmin?: boolean;
    skipServerPersist?: boolean;
  },
): { ok: true } | { ok: false; message: string } {
  const plan = planById(opts.planId);
  if (!plan || plan.id === LIFETIME_PLAN.id) {
    return { ok: false, message: "Unknown subscription plan." };
  }
  if (plan.price > 0) {
    return {
      ok: false,
      message: `${plan.label} costs $${plan.price.toFixed(2)}/mo and cannot be unlocked for free.`,
    };
  }
  if (!meetsPlanFollowerRequirement(plan.id, opts.followerCount, Boolean(opts.isAdmin))) {
    const safeCount = Math.max(0, Math.trunc(Number(opts.followerCount) || 0));
    return {
      ok: false,
      message: `You need ${plan.requiredFollowers.toLocaleString()} followers to unlock ${plan.label}. You have ${safeCount.toLocaleString()}.`,
    };
  }
  const existing = getSubscription(handle);
  const now = new Date().toISOString();
  write(
    handle,
    {
      planId: plan.id,
      status: "active",
      startedAt: existing?.startedAt ?? now,
      paidAt: now,
      paymentMethod: null,
      source: "free",
      code: null,
      currentPeriodEnd: null,
      billing: "monthly",
    },
    ...(opts.skipServerPersist ? [{ skipServerPersist: true }] : []),
  );
  return { ok: true };
}

/** Clear local device override so the authoritative account row takes effect. */
export function clearDeviceSubscription(handle?: string | null) {
  if (!handle || typeof window === "undefined") return;
  try {
    localStorage.removeItem(key(handle));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVT));
}

/** Update the card on an existing subscription. */
export function updatePaymentMethod(handle: string, pm: PaymentMethod) {
  const existing = getSubscription(handle);
  if (!existing) return;
  write(handle, { ...existing, paymentMethod: pm });
}

/**
 * Mark a plan pending until payment clears.
 */
export function requestPayment(handle: string, planId: string) {
  const existing = getSubscription(handle);
  const now = new Date();
  write(handle, {
    planId,
    status: "pending",
    startedAt: existing?.startedAt ?? now.toISOString(),
    paidAt: null,
    paymentMethod: existing?.paymentMethod ?? null,
  });
}

/** Mark the current pending subscription active. */
export function confirmPayment(handle: string) {
  const existing = getSubscription(handle);
  if (!existing) return;
  write(handle, {
    ...existing,
    status: "active",
    paidAt: new Date().toISOString(),
    source: "payment",
    code: null,
    currentPeriodEnd: null,
  });
}

/**
 * Grant a plan from a redeemed subscription code.
 */
export function applyCodeSubscription(
  handle: string,
  opts: { planId: string; code: string; months: number; endsAt?: string | null },
): Subscription {
  const existing = getSubscription(handle);
  const now = new Date();

  const existingEnd = existing?.currentPeriodEnd ? new Date(existing.currentPeriodEnd) : null;
  let end: Date;
  if (existing?.source === "code" && existingEnd && existingEnd.getTime() > now.getTime()) {
    end = new Date(existingEnd);
    end.setMonth(end.getMonth() + opts.months);
  } else if (opts.endsAt) {
    end = new Date(opts.endsAt);
  } else {
    end = new Date(now);
    end.setMonth(end.getMonth() + opts.months);
  }

  write(handle, {
    planId: opts.planId,
    status: "active",
    startedAt: existing?.startedAt ?? now.toISOString(),
    paidAt: now.toISOString(),
    paymentMethod: null,
    source: "code",
    code: opts.code,
    currentPeriodEnd: end.toISOString(),
  });

  return getSubscription(handle) as Subscription;
}

/**
 * Cancel the plan on the device and account. Pass `planId` (`"4k"` / `"8k"`) to
 * cancel only the Ultra HD quality add-on without cancelling Plus / Pro / VIP.
 */
export function cancelSubscription(handle: string, targetPlanId?: string) {
  if (isQualityPlanId(targetPlanId)) {
    const existingQuality = getQualitySubscription(handle);
    const qualityId = existingQuality?.planId ?? targetPlanId;
    writeQuality(handle, null);
    if (qualityId && qualityId !== LIFETIME_PLAN.id) {
      void cancelAccountSubscriptionForHandle(handle, qualityId).catch(() => {
        /* background sync */
      });
    }
    return;
  }

  const existing = getSubscription(handle);
  const planId = existing?.planId;
  write(handle, null);
  clearLocalTrialCache(handle);
  if (planId) {
    void cancelAccountSubscriptionForHandle(handle, planId).catch(() => {
      /* background sync */
    });
  }
}

/** True when the plan is giving them perks right now. */
export function isActive(sub: Subscription | null): boolean {
  return sub?.status === "active";
}

/* -------------------------------------------------------------------------- */
/*  Offline mode access                                                       */
/* -------------------------------------------------------------------------- */

const PLAN_RANK: Record<string, number> = { plus: 1, pro: 2, vip: 3, all: 4 };

/** Highest live plan, including every running trial. Higher tiers include lower tiers. */
export function planInForce(handle?: string | null): string | null {
  const sub = getSubscription(handle);
  const plans = activeTrials(handle).map((trial) => trial.planId);
  if (sub && isActive(sub)) plans.push(sub.planId);
  return plans.sort((a, b) => (PLAN_RANK[b] ?? 0) - (PLAN_RANK[a] ?? 0))[0] ?? null;
}

export function hasPlanAccess(handle: string | null | undefined, planId: string): boolean {
  const sub = getSubscription(handle);
  const plans = activeTrials(handle).map((trial) => trial.planId);
  if (sub && isActive(sub)) plans.push(sub.planId);

  if (planId === "4k" || planId === "8k") {
    const quality = getQualitySubscription(handle);
    if (
      quality &&
      isActive(quality) &&
      (quality.planId === "all" ||
        quality.planId === "8k" ||
        (quality.planId === "4k" && planId === "4k"))
    ) {
      return true;
    }
    if (planId === "8k") {
      return plans.some((actual) => actual === "all" || actual === "vip");
    }
    return plans.some(
      (actual) => actual === "all" || actual === "vip" || actual === "pro" ||
        actual === "4k",
    );
  }

  const required = PLAN_RANK[planId];
  // All Access deliberately covers future tiers too.
  if (!required) return plans.includes("all");
  return plans.some((actual) => (PLAN_RANK[actual] ?? 0) >= required);
}

/** True when Pro, VIP, or All Access is live (paid, code, lifetime, or trial). */
export function has4kAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "4k");
}

/** True when VIP or All Access is live (paid, code, lifetime, or trial). */
export function has8kAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "8k");
}

/** Highest streaming/capture resolution the account is entitled to use. */
export function maxAllowedQuality(handle?: string | null): "8k" | "4k" | "1080p" {
  if (has8kAccess(handle)) return "8k";
  if (has4kAccess(handle)) return "4k";
  return "1080p";
}

export function isTrialing(handle?: string | null, planId?: string | null): boolean {
  return isTrialActive(handle, planId);
}

export function hasOfflineAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "plus");
}

export function hasMusicOfflineAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "plus");
}

export function hasBackgroundPlayAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "vip");
}

/** True when VIP (or lifetime All Access) is live: paid, code, lifetime, or trial. */
export function hasAiCallAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "vip");
}

/** True when Pro, VIP, or lifetime All Access is live (paid, code, lifetime, or 1-year trial). */
export function hasExclusiveShopAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "pro");
}

/** Pro and higher remove short-form feed and Videos-tab ads, including trials. */
export function hasAdFreeAccess(handle?: string | null): boolean {
  return hasPlanAccess(handle, "pro");
}

export function planUnlocksBackgroundPlay(handle?: string | null): boolean {
  const sub = getSubscription(handle);
  if (!isActive(sub)) return false;
  return planIncludesBackgroundPlay(sub?.planId);
}

export function planUnlocksMusicOffline(handle?: string | null): boolean {
  const sub = getSubscription(handle);
  if (!isActive(sub)) return false;
  return planIncludesMusicOffline(sub?.planId);
}

export function planUnlocksOffline(handle?: string | null): boolean {
  const sub = getSubscription(handle);
  if (!isActive(sub)) return false;
  return planIncludesOffline(sub?.planId);
}

/**
 * Re-renders the caller whenever the active subscription, account row, lifetime
 * grant, or 1-year free trial changes (or expires while the screen is open).
 */
export function usePlanEntitlementSync(handle?: string | null): void {
  const [, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    let expiryTimer: number | null = null;
    const scheduleExpiry = () => {
      if (expiryTimer !== null) {
        window.clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      const nextTrial = activeTrial(handle);
      if (!nextTrial) return;
      const ms = new Date(nextTrial.endsAt).getTime() - Date.now();
      if (Number.isFinite(ms) && ms > 0) {
        const delay = Math.min(ms + 25, 2_147_483_647);
        expiryTimer = window.setTimeout(sync, delay);
      }
    };
    const sync = () => {
      if (!alive) return;
      setTick((t) => t + 1);
      scheduleExpiry();
    };
    scheduleExpiry();
    window.addEventListener(EVT, sync);
    window.addEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
    window.addEventListener(LIFETIME_EVENT, sync);
    window.addEventListener(TRIAL_EVENT, sync);
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    void refreshAccountSubscription(handle).then(sync);
    void refreshLifetime(handle).then(sync);
    return () => {
      alive = false;
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
      window.removeEventListener(EVT, sync);
      window.removeEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
      window.removeEventListener(LIFETIME_EVENT, sync);
      window.removeEventListener(TRIAL_EVENT, sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
    };
  }, [handle]);
}

export function useOfflineUnlocked(handle?: string | null): boolean {
  const [unlocked, setUnlocked] = useState(() => hasOfflineAccess(handle));

  useEffect(() => {
    let alive = true;
    let expiryTimer: number | null = null;
    const scheduleExpiry = () => {
      if (expiryTimer !== null) {
        window.clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      const nextTrial = activeTrial(handle);
      if (!nextTrial) return;
      const ms = new Date(nextTrial.endsAt).getTime() - Date.now();
      if (Number.isFinite(ms) && ms > 0) {
        const delay = Math.min(ms + 25, 2_147_483_647);
        expiryTimer = window.setTimeout(sync, delay);
      }
    };
    const sync = () => {
      if (!alive) return;
      setUnlocked(hasOfflineAccess(handle));
      scheduleExpiry();
    };
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
    window.addEventListener(LIFETIME_EVENT, sync);
    window.addEventListener(TRIAL_EVENT, sync);
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    void refreshAccountSubscription(handle).then(sync);
    void refreshLifetime(handle).then(sync);
    return () => {
      alive = false;
      if (expiryTimer !== null) window.clearTimeout(expiryTimer);
      window.removeEventListener(EVT, sync);
      window.removeEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
      window.removeEventListener(LIFETIME_EVENT, sync);
      window.removeEventListener(TRIAL_EVENT, sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
    };
  }, [handle]);

  return unlocked;
}

export function useExclusiveShopUnlocked(handle?: string | null): boolean {
  usePlanEntitlementSync(handle);
  return hasExclusiveShopAccess(handle);
}

/** Why offline mode is locked, so the UI can say something useful. */
export type OfflineLockReason =
  "signed-out" | "no-plan" | "plan-lacks-offline" | "expired" | "trial-ended";

export function offlineLockReason(handle?: string | null): OfflineLockReason | null {
  if (hasOfflineAccess(handle)) return null;
  if (!handle) return "signed-out";
  const sub = getSubscription(handle);
  if (!sub) {
    const usedAnyOfflineTrial = PLANS.filter((p) => p.offline).some((p) =>
      hasUsedTrial(handle, p.id),
    );
    return usedAnyOfflineTrial ? "trial-ended" : "no-plan";
  }
  if (sub.status === "expired" || sub.status === "pending") return "expired";
  return "plan-lacks-offline";
}

export function musicOfflineLockReason(handle?: string | null): OfflineLockReason | null {
  if (hasMusicOfflineAccess(handle)) return null;
  if (!handle) return "signed-out";
  const sub = getSubscription(handle);
  if (!sub) {
    const usedAnyMusicTrial = PLANS.filter((p) => p.musicOffline).some((p) =>
      hasUsedTrial(handle, p.id),
    );
    return usedAnyMusicTrial ? "trial-ended" : "no-plan";
  }
  if (sub.status === "expired" || sub.status === "pending") return "expired";
  return "plan-lacks-offline";
}

export function backgroundPlayLockReason(handle?: string | null): OfflineLockReason | null {
  if (hasBackgroundPlayAccess(handle)) return null;
  if (!handle) return "signed-out";
  const sub = getSubscription(handle);
  if (!sub) {
    const usedAnyBackgroundTrial = PLANS.filter((p) => p.backgroundPlay).some((p) =>
      hasUsedTrial(handle, p.id),
    );
    return usedAnyBackgroundTrial ? "trial-ended" : "no-plan";
  }
  if (sub.status === "expired" || sub.status === "pending") return "expired";
  return "plan-lacks-offline";
}

/**
 * Reactive subscription for this handle.
 */
export function useSubscription(handle?: string | null) {
  const [sub, setSub] = useState<Subscription | null>(() => getSubscription(handle));

  useEffect(() => {
    const sync = () => setSub(getSubscription(handle));
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
    window.addEventListener(LIFETIME_EVENT, sync);
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    void refreshAccountSubscription(handle);
    void refreshLifetime(handle);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
      window.removeEventListener(LIFETIME_EVENT, sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
    };
  }, [handle]);

  return sub;
}

export function useQualitySubscription(handle?: string | null) {
  const [sub, setSub] = useState<Subscription | null>(() => getQualitySubscription(handle));

  useEffect(() => {
    const sync = () => setSub(getQualitySubscription(handle));
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
    window.addEventListener(LIFETIME_EVENT, sync);
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    void refreshAccountSubscription(handle);
    void refreshLifetime(handle);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener(ACCOUNT_SUBSCRIPTION_EVENT, sync);
      window.removeEventListener(LIFETIME_EVENT, sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
    };
  }, [handle]);

  return sub;
}

/** Reactive 4K/8K entitlement state for the signed-in handle. */
export function useQualityEntitlement(handle?: string | null): {
  has4k: boolean;
  has8k: boolean;
  maxQuality: "8k" | "4k" | "1080p";
  sub: Subscription | null;
} {
  usePlanEntitlementSync(handle);
  const sub = useSubscription(handle);
  return {
    has4k: has4kAccess(handle),
    has8k: has8kAccess(handle),
    maxQuality: maxAllowedQuality(handle),
    sub,
  };
}
