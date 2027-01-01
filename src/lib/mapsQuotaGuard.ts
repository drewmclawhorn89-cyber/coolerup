import {
  GMP_QUOTA_EXCEEDED_EVENT,
  dispatchGoogleMapsQuotaExceeded,
  isGoogleMapsQuotaError,
} from "./googleMaps";

let installed = false;

/**
 * Installs Tier 1 Google Maps Platform quota and auth failure listeners in the
 * browser without executing during SSR.
 */
export function installGoogleMapsQuotaGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const win = window as Window & { gm_authFailure?: () => void };
  const prevAuthFailure = win.gm_authFailure;
  win.gm_authFailure = () => {
    prevAuthFailure?.();
    dispatchGoogleMapsQuotaExceeded();
  };

  const origError = console.error;
  console.error = (...args: unknown[]) => {
    origError.apply(console, args);
    if (args.some((arg) => isGoogleMapsQuotaError(arg))) {
      window.dispatchEvent(new CustomEvent(GMP_QUOTA_EXCEEDED_EVENT));
    }
  };
}
