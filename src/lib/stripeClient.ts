/**
 * Browser loader for Stripe.js (`https://js.stripe.com/v3/`).
 *
 * Raw card numbers stay inside Stripe's hosted iframe and are tokenized
 * directly with Stripe before Coolerup ever hears about the charge.
 */

const STRIPE_JS_SRC = "https://js.stripe.com/v3/";

export type StripeCardElement = {
  mount: (domElement: HTMLElement | string) => void;
  unmount: () => void;
  destroy: () => void;
  on: (
    event: string,
    handler: (ev: { complete?: boolean; error?: { message?: string } }) => void,
  ) => void;
};

export type StripeElements = {
  create: (type: "card", options?: Record<string, unknown>) => StripeCardElement;
};

export type StripeInstance = {
  elements: (options?: Record<string, unknown>) => StripeElements;
  confirmCardPayment: (
    clientSecret: string,
    data: {
      payment_method: {
        card: StripeCardElement;
        billing_details?: { name?: string };
      };
    },
  ) => Promise<{
    error?: { message?: string };
    paymentIntent?: { id?: string; status?: string };
  }>;
};

type StripeWindow = Window & {
  Stripe?: (publishableKey: string) => StripeInstance;
};

const ENV_PUBLISHABLE_KEY = (
  (import.meta.env?.["VITE_STRIPE_PUBLISHABLE_KEY"] as string | undefined) ??
  (import.meta.env?.["VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"] as string | undefined) ??
  ""
).trim();

export function envStripePublishableKey(): string | null {
  return ENV_PUBLISHABLE_KEY.startsWith("pk_") ? ENV_PUBLISHABLE_KEY : null;
}

let scriptPromise: Promise<boolean> | null = null;

export function loadStripeScript(): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (typeof (window as StripeWindow).Stripe === "function") {
    return Promise.resolve(true);
  }
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${STRIPE_JS_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () =>
        done(typeof (window as StripeWindow).Stripe === "function"),
      );
      existing.addEventListener("error", () => done(false));
      setTimeout(() => done(typeof (window as StripeWindow).Stripe === "function"), 4000);
      return;
    }

    const script = document.createElement("script");
    script.src = STRIPE_JS_SRC;
    script.async = true;
    script.onload = () => done(typeof (window as StripeWindow).Stripe === "function");
    script.onerror = () => done(false);
    document.head.appendChild(script);
    setTimeout(() => done(typeof (window as StripeWindow).Stripe === "function"), 7000);
  }).then((ok) => {
    if (!ok) scriptPromise = null;
    return ok;
  });

  return scriptPromise;
}

export async function getStripeClient(
  publishableKey?: string | null,
): Promise<StripeInstance | null> {
  const key = (publishableKey?.trim() || envStripePublishableKey() || "").trim();
  if (!key.startsWith("pk_")) return null;
  const loaded = await loadStripeScript();
  if (!loaded || typeof window === "undefined") return null;
  const factory = (window as StripeWindow).Stripe;
  return typeof factory === "function" ? factory(key) : null;
}

export function isRunningInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}
