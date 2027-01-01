/**
 * Availability state for Local mode (/local).
 *
 * Local mode is enabled and available in navigation, error fallbacks, and /local.
 */

export const LOCAL_MODE_SUNSET_YEAR = 2027;
export const LOCAL_MODE_SUNSET_MONTH = 0; // January (0-indexed)
export const LOCAL_MODE_SUNSET_DAY = 5;
export const LOCAL_MODE_ENDED_KEY = "coolerup-local-mode-ended-v1";

/** Reference date helper kept for backwards compatibility with existing callers/tests. */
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

/** Local mode is active. */
export function isLocalModeSunsetReached(_now?: Date): boolean {
  return false;
}

/** Local mode has not ended. */
export function hasLocalModeEnded(_explicitNow?: Date): boolean {
  return false;
}

/** Local mode is available. */
export function isLocalModeAvailable(_explicitNow?: Date): boolean {
  return true;
}

/** React hook returning whether Local mode is available (always true). */
export function useLocalModeAvailable(): boolean {
  return true;
}
