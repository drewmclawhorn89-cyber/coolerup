/**
 * Local mode (/local) is permanently turned off.
 *
 * `isLocalModeAvailable` and `useLocalModeAvailable` always return `false` so
 * Local mode entry points stay hidden and `/local` redirects back to the main app.
 */

export const LOCAL_MODE_SUNSET_YEAR = 2027;
export const LOCAL_MODE_SUNSET_MONTH = 0; // January (0-indexed)
export const LOCAL_MODE_SUNSET_DAY = 5;
export const LOCAL_MODE_ENDED_KEY = "coolerup-local-mode-ended-v1";

/** Exact local midnight of the original scheduled sunset (01/05/27 00:00:00). */
export function localModeSunsetAt(): Date {
  return new Date(
    LOCAL_MODE_SUNSET_YEAR,
    LOCAL_MODE_SUNSET_MONTH,
    LOCAL_MODE_SUNSET_DAY,
    0,
    0,
    0,
    0,
  );
}

/** Local mode is permanently ended regardless of date. */
export function isLocalModeSunsetReached(_now?: Date): boolean {
  return true;
}

/** Local mode has permanently ended. */
export function hasLocalModeEnded(_explicitNow?: Date): boolean {
  return true;
}

/** Local mode is permanently off. */
export function isLocalModeAvailable(_explicitNow?: Date): boolean {
  return false;
}

/** React hook returning whether Local mode is available (always false). */
export function useLocalModeAvailable(): boolean {
  return false;
}
