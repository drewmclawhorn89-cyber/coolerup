export const PAYMENT_TIMEOUT_MS = 10_000;
export const PAYMENT_FAILED_MESSAGE = "Payment did not go through";
export const PAYMENTS_UNAVAILABLE_MESSAGE = "Payments are unavailable right now";

export class PaymentTimeoutError extends Error {
  constructor(message = PAYMENT_FAILED_MESSAGE) {
    super(message);
    this.name = "PaymentTimeoutError";
  }
}

/**
 * Race any payment promise against a strict timeout (default 10s) so no
 * paid screen can ever get stuck on "Processing...".
 */
export function withPaymentTimeout<T>(
  promise: Promise<T>,
  ms = PAYMENT_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new PaymentTimeoutError(PAYMENT_FAILED_MESSAGE));
    }, ms);

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Navigate back to the main feed cleanly from any payment screen.
 */
export function navigateBackToFeed(navigate?: (opts: { to: "/" }) => unknown): void {
  if (navigate) {
    try {
      void navigate({ to: "/" });
      return;
    } catch {
      // fall through to window navigation
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.location.assign("/");
    } catch {
      // ignore in non-navigation environments (e.g. jsdom tests)
    }
  }
}
