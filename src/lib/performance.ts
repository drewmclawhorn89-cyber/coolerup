/**
 * Lightweight runtime scheduling & hardware-tier helpers.
 * Zero UI side effects — used internally to keep scrolling 60-120fps and
 * startup snappy across low-end phones, tablets, and high-end desktops.
 */
import { isLiteMode } from "./network";

type IdleHandle = number;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function isConstrainedDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (isLiteMode()) return true;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.deviceMemory === "number" && nav.deviceMemory <= 2) return true;
  if (typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 2) return true;
  return false;
}

/**
 * Run non-urgent work during browser idle periods so touches, video frames,
 * and route transitions never hitch on the main thread.
 */
export function scheduleIdle(fn: () => void, timeoutMs = 400): () => void {
  if (typeof window === "undefined") return () => {};
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => IdleHandle;
      cancelIdleCallback?: (id: IdleHandle) => void;
    }
  ).requestIdleCallback;
  const cic = (
    window as Window & {
      cancelIdleCallback?: (id: IdleHandle) => void;
    }
  ).cancelIdleCallback;

  if (typeof ric === "function") {
    const id = ric(fn, { timeout: timeoutMs });
    return () => {
      try {
        cic?.(id);
      } catch {
        /* ignore */
      }
    };
  }

  const timer = window.setTimeout(fn, Math.min(timeoutMs, 150));
  return () => window.clearTimeout(timer);
}
