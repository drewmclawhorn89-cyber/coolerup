/**
 * Owner-only "test the Christmas Update" switch.
 *
 * The real Christmas Update turns itself on with a plain date check (see
 * `@/lib/christmas` and `@/lib/christmas-codes`). That's great for shipping, but
 * it means there is no way to look at the update in July. This module adds a
 * local, per-device override that only the owner can reach from Settings.
 *
 * The flag lives in `localStorage` under `christmas-test-override`, so it never
 * touches the database, never affects other users, and disappears when the
 * owner clears their site data. Both Christmas gates OR this flag into their
 * date check, and both hooks listen for the `christmas-test-change` event so the
 * whole app flips instantly when the switch is toggled.
 *
 * Keep this file free of React APIs at module scope so it can be imported from
 * anywhere. The hook lives at the bottom.
 */
/** The only account allowed to see the test switch. */
export const CHRISTMAS_TEST_OWNER = "drewmclawhorn3";

/** localStorage key holding the override. */
export const CHRISTMAS_TEST_KEY = "christmas-test-override";

/** Fired on `window` whenever the override changes, so hooks can re-read it. */
export const CHRISTMAS_TEST_EVENT = "christmas-test-change";

/** True when the current handle is the owner allowed to run the test mode. */
export function isChristmasTestOwner(handle: string | null | undefined): boolean {
  return (handle ?? "").replace(/^@/, "").toLowerCase() === CHRISTMAS_TEST_OWNER;
}

/** Always false — Christmas theme has been removed. */
export function isChristmasTestMode(): boolean {
  return false;
}

/** Clear the override key so Christmas mode stays off. */
export function setChristmasTestMode(_on: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CHRISTMAS_TEST_KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(CHRISTMAS_TEST_EVENT));
}

/** React binding for `isChristmasTestMode()` (always off). */
export function useChristmasTestMode(): boolean {
  return false;
}
