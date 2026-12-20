/** Minimum camera recording length in seconds (15 seconds). */
export const MIN_RECORD_SECONDS = 15;

/** Maximum camera recording length in seconds (10 minutes). */
export const MAX_RECORD_SECONDS = 600;

/** Default camera recording length when opening the recorder (1 minute). */
export const DEFAULT_RECORD_SECONDS = 60;

/** Quick-tap duration presets spanning 15 seconds to 10 minutes. */
export const RECORD_DURATION_PRESETS = [15, 30, 60, 180, 300, 600] as const;

/** Clamp any duration input cleanly into the supported 15s–10m range. */
export function clampRecordDuration(seconds: number): number {
  if (!Number.isFinite(seconds)) return DEFAULT_RECORD_SECONDS;
  return Math.min(MAX_RECORD_SECONDS, Math.max(MIN_RECORD_SECONDS, Math.round(seconds)));
}

/** Short label for duration selector buttons and descriptions ("15s", "30s", "1m", "1m 30s", "10m"). */
export function formatRecordPresetLabel(seconds: number): string {
  const safe = clampRecordDuration(seconds);
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

/** Zero-padded recording timer format ("0:30", "1:00", "10:00"). */
export function formatRecordClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** True when `seconds` matches one of the standard preset buttons. */
export function isRecordDurationPreset(seconds: number): boolean {
  return (RECORD_DURATION_PRESETS as readonly number[]).includes(seconds);
}
