/** Public Stripe keys only. Managed Payments controls the build environment. */
type ViteEnv = Record<string, unknown>;
const ENV: ViteEnv = {
  VITE_PAYMENTS_CLIENT_TOKEN: import.meta.env['VITE_PAYMENTS_CLIENT_TOKEN'],
  VITE_STRIPE_PUBLISHABLE_KEY: import.meta.env['VITE_STRIPE_PUBLISHABLE_KEY'],
  VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY: import.meta.env['VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY'],
};

function readEnv(name: string): string {
  const fromProcess = typeof process !== "undefined" ? process.env[name] : undefined;
  const raw = typeof fromProcess === "string" ? fromProcess : ENV[name];
  return typeof raw === "string" ? raw.trim() : "";
}

export function resolveStripePublishableKey(): string {
  // A present but invalid managed token must not fall through to a live key.
  const managed = readEnv("VITE_PAYMENTS_CLIENT_TOKEN");
  if (managed) return /^pk_(test|live)_[A-Za-z0-9]+$/.test(managed) ? managed : "";
  for (const name of ["VITE_STRIPE_PUBLISHABLE_KEY", "VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY"]) {
    const value = readEnv(name);
    if (/^pk_(test|live)_[A-Za-z0-9]+$/.test(value)) return value;
  }
  return "";
}

export const STRIPE_PUBLISHABLE_KEY = resolveStripePublishableKey();
export function stripeConfigured(): boolean {
  return Boolean(resolveStripePublishableKey());
}
export function stripeLiveMode(): boolean {
  return resolveStripePublishableKey().startsWith("pk_live_");
}
export function missingStripeConfig(): string[] {
  return stripeConfigured() ? [] : ["VITE_PAYMENTS_CLIENT_TOKEN"];
}
