import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  TRIAL_MS,
  activeTrial,
  formatTrialRemaining,
  getTrial,
  hasUsedTrial,
  isTrialActive,
  startTrial,
  syncTrialsFromAccount,
  trialRemainingMs,
} from "@/lib/trial";
import {
  hasAdFreeAccess,
  hasBackgroundPlayAccess,
  hasExclusiveShopAccess,
  hasMusicOfflineAccess,
  hasOfflineAccess,
  hasPlanAccess,
  offlineLockReason,
  planInForce,
  useExclusiveShopUnlocked,
  useOfflineUnlocked,
  usePlanEntitlementSync,
} from "@/lib/subscriptions";
import { setCachedAccountSubscription } from "@/lib/accountSubscriptions";

/**
 * Every plan carries its own one-month free trial. These tests pin the length,
 * the one-shot-per-plan rule, the per-plan isolation and the way each month
 * feeds the plan and offline gates.
 */

const H = "trial-tester";

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("trial length", () => {
  it("is exactly one month (30 days)", () => {
    expect(TRIAL_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("ends one month after it starts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const trial = startTrial(H, "pro")!;
    expect(trial.planId).toBe("pro");
    expect(trial.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(trial.endsAt).toBe("2026-01-31T00:00:00.000Z");
    expect(trialRemainingMs(H, "pro")).toBe(TRIAL_MS);
  });
});

describe("starting a trial", () => {
  it("does nothing for a signed-out visitor", () => {
    expect(startTrial(null, "pro")).toBeNull();
    expect(startTrial(undefined, "pro")).toBeNull();
    expect(hasUsedTrial(null, "pro")).toBe(false);
  });

  it("does nothing without a plan", () => {
    expect(startTrial(H)).toBeNull();
    expect(startTrial(H, null)).toBeNull();
    expect(hasUsedTrial(H)).toBe(false);
  });

  it("records the trial against the plan", () => {
    expect(hasUsedTrial(H, "pro")).toBe(false);
    startTrial(H, "pro");
    expect(hasUsedTrial(H, "pro")).toBe(true);
    expect(getTrial(H, "pro")?.endsAt).toBeTruthy();
  });

  it("gives every plan its own month", () => {
    startTrial(H, "plus");
    expect(hasUsedTrial(H, "plus")).toBe(true);
    // Trying Plus must not burn the Pro or VIP month.
    expect(hasUsedTrial(H, "pro")).toBe(false);
    expect(hasUsedTrial(H, "vip")).toBe(false);
    startTrial(H, "pro");
    startTrial(H, "vip");
    expect(hasUsedTrial(H, "pro")).toBe(true);
    expect(hasUsedTrial(H, "vip")).toBe(true);
  });

  it("never hands out a second month on the same plan", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const first = startTrial(H, "pro")!;
    // After the 30-day month ends they come back for more.
    vi.setSystemTime(new Date("2026-02-01T00:00:00.000Z"));
    const again = startTrial(H, "pro")!;
    expect(again.startedAt).toBe(first.startedAt);
    expect(again.endsAt).toBe(first.endsAt);
    expect(isTrialActive(H, "pro")).toBe(false);
  });

  it("keeps each account's trial separate", () => {
    startTrial(H, "pro");
    expect(hasUsedTrial(H, "pro")).toBe(true);
    expect(hasUsedTrial("someone-else", "pro")).toBe(false);
  });
});

describe("expiry", () => {
  it("is active right up to the end of the month", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "pro");
    vi.setSystemTime(new Date("2026-01-30T23:59:00.000Z"));
    expect(isTrialActive(H, "pro")).toBe(true);
    expect(trialRemainingMs(H, "pro")).toBe(60 * 1000);
  });

  it("is over at the one-month mark", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "pro");
    vi.setSystemTime(new Date("2026-01-31T00:00:00.000Z"));
    expect(isTrialActive(H, "pro")).toBe(false);
    expect(trialRemainingMs(H, "pro")).toBe(0);
    expect(hasUsedTrial(H, "pro")).toBe(true);
  });

  it("never reports negative time left", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "pro");
    vi.setSystemTime(new Date("2026-03-05T00:00:00.000Z"));
    expect(trialRemainingMs(H, "pro")).toBe(0);
  });

  it("ignores a corrupt record", () => {
    localStorage.setItem(`trial:${H}:pro`, "not json");
    expect(getTrial(H, "pro")).toBeNull();
    expect(isTrialActive(H, "pro")).toBe(false);
    expect(hasUsedTrial(H, "pro")).toBe(false);
  });
});

describe("the running trial", () => {
  it("reports whichever trial is live", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "plus");
    expect(activeTrial(H)?.planId).toBe("plus");
    vi.setSystemTime(new Date("2026-01-10T00:00:00.000Z"));
    startTrial(H, "vip");
    // VIP ends later, so it is the one in force.
    expect(activeTrial(H)?.planId).toBe("vip");
    expect(trialRemainingMs(H)).toBe(TRIAL_MS);
  });

  it("is null once every month has run out", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "plus");
    vi.setSystemTime(new Date("2026-02-05T00:00:00.000Z"));
    expect(activeTrial(H)).toBeNull();
  });
});

describe("legacy records", () => {
  it("migrates the old plan-less trial onto Pro", () => {
    localStorage.setItem(
      `trial:${H}`,
      JSON.stringify({
        startedAt: new Date("2026-01-01T00:00:00.000Z").toISOString(),
        endsAt: new Date("2026-01-31T00:00:00.000Z").toISOString(),
      }),
    );
    expect(getTrial(H, "pro")?.planId).toBe("pro");
    expect(hasUsedTrial(H, "pro")).toBe(true);
    // The old trial was an offline trial, so it does not burn Plus or VIP.
    expect(hasUsedTrial(H, "plus")).toBe(false);
    expect(hasUsedTrial(H, "vip")).toBe(false);
  });
});

describe("countdown label", () => {
  it("formats days, hours, and mm:ss cleanly", () => {
    expect(formatTrialRemaining(TRIAL_MS)).toBe("30d");
    expect(formatTrialRemaining(29 * 24 * 60 * 60 * 1000 + 23 * 60 * 60 * 1000)).toBe("29d 23h");
    expect(formatTrialRemaining(2 * 60 * 60 * 1000 + 15 * 60 * 1000)).toBe("2h 15m");
    expect(formatTrialRemaining(59 * 60 * 1000 + 59 * 1000)).toBe("59:59");
    expect(formatTrialRemaining(9 * 1000)).toBe("0:09");
    expect(formatTrialRemaining(0)).toBe("0:00");
    expect(formatTrialRemaining(-5000)).toBe("0:00");
  });
});

describe("a trial unlocks its plan", () => {
  it("puts the trialed plan in force", () => {
    expect(planInForce(H)).toBeNull();
    startTrial(H, "vip");
    expect(planInForce(H)).toBe("vip");
    expect(hasPlanAccess(H, "vip")).toBe(true);
    expect(hasPlanAccess(H, "pro")).toBe(true);
    expect(hasPlanAccess(H, "plus")).toBe(true);
  });

  it("stops being in force when the month ends", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "plus");
    vi.setSystemTime(new Date("2026-01-31T00:00:01.000Z"));
    expect(planInForce(H)).toBeNull();
    expect(hasPlanAccess(H, "plus")).toBe(false);
  });
});

describe("the trial unlocks offline mode", () => {
  it("unlocks saving on a Pro trial for a viewer with no plan", () => {
    expect(hasOfflineAccess(H)).toBe(false);
    startTrial(H, "pro");
    expect(hasOfflineAccess(H)).toBe(true);
    expect(offlineLockReason(H)).toBeNull();
  });

  it("unlocks saving on a VIP trial", () => {
    startTrial(H, "vip");
    expect(hasOfflineAccess(H)).toBe(true);
  });

  it("unlocks saving on a Plus trial, because Plus now includes offline video", () => {
    startTrial(H, "plus");
    expect(hasOfflineAccess(H)).toBe(true);
    expect(offlineLockReason(H)).toBeNull();
  });

  it("locks again once the Pro month is up", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "pro");
    vi.setSystemTime(new Date("2026-01-31T00:00:01.000Z"));
    expect(hasOfflineAccess(H)).toBe(false);
    expect(offlineLockReason(H)).toBe("trial-ended");
  });

  it("keeps a paid Plus plan unlocked for offline video after the trial", () => {
    // The plan lives on the account, not the device.
    setCachedAccountSubscription(H, {
      planId: "plus",
      status: "active",
      startedAt: new Date().toISOString(),
    });
    expect(hasOfflineAccess(H)).toBe(true);
    expect(offlineLockReason(H)).toBeNull();
  });

  it("does not give a signed-out visitor a trial", () => {
    expect(hasOfflineAccess(null)).toBe(false);
    expect(offlineLockReason(null)).toBe("signed-out");
  });
});

describe("each plan's trial unlocks all perks in that plan", () => {
  it.each([
    ["plus", false],
    ["pro", true],
    ["vip", true],
  ] as const)("%s trial ad-free access is %s", (planId, expected) => {
    startTrial(H, planId);
    expect(hasAdFreeAccess(H)).toBe(expected);
  });

  it.each([
    ["plus", false],
    ["pro", true],
    ["vip", true],
  ] as const)("%s paid subscription ad-free access is %s", (planId, expected) => {
    setCachedAccountSubscription(H, {
      planId,
      status: "active",
      startedAt: new Date().toISOString(),
    });
    expect(hasAdFreeAccess(H)).toBe(expected);
  });

  it("keeps ads for free accounts and signed-out visitors", () => {
    expect(hasAdFreeAccess(H)).toBe(false);
    expect(hasAdFreeAccess(null)).toBe(false);
  });

  it("restores ads when a Pro trial expires", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "pro");
    expect(hasAdFreeAccess(H)).toBe(true);
    vi.setSystemTime(new Date("2026-01-31T00:00:00.000Z"));
    expect(hasAdFreeAccess(H)).toBe(false);
  });

  it("unlocks exclusive shop tops & names for Pro and VIP trials, not Plus", () => {
    startTrial(H, "plus");
    expect(hasOfflineAccess(H)).toBe(true);
    expect(hasExclusiveShopAccess(H)).toBe(false);
    expect(hasMusicOfflineAccess(H)).toBe(false);
    expect(hasBackgroundPlayAccess(H)).toBe(false);

    localStorage.clear();
    startTrial(H, "pro");
    expect(hasOfflineAccess(H)).toBe(true);
    expect(hasExclusiveShopAccess(H)).toBe(true);
    expect(hasMusicOfflineAccess(H)).toBe(false);
    expect(hasBackgroundPlayAccess(H)).toBe(false);

    localStorage.clear();
    startTrial(H, "vip");
    expect(hasOfflineAccess(H)).toBe(true);
    expect(hasExclusiveShopAccess(H)).toBe(true);
    expect(hasMusicOfflineAccess(H)).toBe(true);
    expect(hasBackgroundPlayAccess(H)).toBe(true);
  });

  it("keeps VIP perks unlocked even if a Plus trial is started later", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "vip");
    vi.setSystemTime(new Date("2026-01-05T00:00:00.000Z"));
    startTrial(H, "plus");

    expect(hasOfflineAccess(H)).toBe(true);
    expect(hasExclusiveShopAccess(H)).toBe(true);
    expect(hasMusicOfflineAccess(H)).toBe(true);
    expect(hasBackgroundPlayAccess(H)).toBe(true);
  });

  it("matches handles regardless of casing or surrounding spaces", () => {
    startTrial("TrialTester", "vip");
    expect(hasOfflineAccess("trialtester")).toBe(true);
    expect(hasMusicOfflineAccess(" trialtester ")).toBe(true);
    expect(hasBackgroundPlayAccess("TRIALTESTER")).toBe(true);
  });

  it("hydrates trials from account metadata across devices without extending used trials", () => {
    const startedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 28 * 24 * 60 * 60 * 1000).toISOString();
    syncTrialsFromAccount(H, {
      coolerup_trials: {
        vip: { planId: "vip", startedAt, endsAt },
      },
    });
    expect(isTrialActive(H, "vip")).toBe(true);
    expect(hasOfflineAccess(H)).toBe(true);
    expect(hasMusicOfflineAccess(H)).toBe(true);
    expect(hasBackgroundPlayAccess(H)).toBe(true);
  });
});

describe("reactive UI hooks respond immediately when a trial starts", () => {
  it("updates useOfflineUnlocked, useExclusiveShopUnlocked, and usePlanEntitlementSync live", async () => {
    const hookOffline = renderHook(() => useOfflineUnlocked(H));
    const hookShop = renderHook(() => useExclusiveShopUnlocked(H));
    const hookMusic = renderHook(() => {
      usePlanEntitlementSync(H);
      return hasMusicOfflineAccess(H);
    });
    const hookBg = renderHook(() => {
      usePlanEntitlementSync(H);
      return hasBackgroundPlayAccess(H);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(hookOffline.result.current).toBe(false);
    expect(hookShop.result.current).toBe(false);
    expect(hookMusic.result.current).toBe(false);
    expect(hookBg.result.current).toBe(false);

    await act(async () => {
      startTrial(H, "vip");
      await Promise.resolve();
    });

    expect(hookOffline.result.current).toBe(true);
    expect(hookShop.result.current).toBe(true);
    expect(hookMusic.result.current).toBe(true);
    expect(hookBg.result.current).toBe(true);

    hookOffline.unmount();
    hookShop.unmount();
    hookMusic.unmount();
    hookBg.unmount();
  });

  it("locks useOfflineUnlocked back down automatically when the 1-month trial expires", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    startTrial(H, "plus");
    const hook = renderHook(() => useOfflineUnlocked(H));
    expect(hook.result.current).toBe(true);

    await act(async () => {
      vi.setSystemTime(new Date("2026-01-31T00:00:01.000Z"));
      vi.advanceTimersByTime(TRIAL_MS + 100);
      await Promise.resolve();
    });

    expect(hook.result.current).toBe(false);
    hook.unmount();
  });
});
