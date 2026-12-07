import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";

const STRIPE_API = "https://api.stripe.com/v1";
const GATEWAY_STRIPE_API = "https://connector-gateway.lovable.dev/stripe/v1";

export type ActiveStripeCreds =
  | { kind: "direct"; secretKey: string; mode: "live" | "sandbox" }
  | { kind: "gateway"; connectionKey: string; lovableKey: string; mode: "live" | "sandbox" };

function browserPublishableKey(): string {
  for (const keyName of [
    "VITE_PAYMENTS_CLIENT_TOKEN",
    "VITE_STRIPE_PUBLISHABLE_KEY",
    "VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY",
  ]) {
    const raw = process.env[keyName]?.trim();
    if (raw && raw.startsWith("pk_")) return raw;
  }
  return "";
}

/**
 * Resolves whether this deployment expects sandbox (`pk_test_`) or real live
 * (`pk_live_`) Stripe transactions. Defaults to `"live"` because the default
 * browser publishable key in `stripePublishableKey.ts` is `pk_live_...`.
 */
export function desiredStripeMode(): "live" | "sandbox" {
  const pk = browserPublishableKey();
  if (pk.startsWith("pk_test_")) return "sandbox";
  return "live";
}

function stripeDirectKey(): { key: string; mode: "live" | "sandbox" } | null {
  const raw = process.env["STRIPE_SECRET_KEY"]?.trim();
  if (!raw || !raw.startsWith("sk_")) return null;
  return {
    key: raw,
    mode: raw.startsWith("sk_live_") ? "live" : "sandbox",
  };
}

/**
 * Picks the active Stripe server credentials matching `desiredStripeMode()`.
 *
 * When in live mode (the default for real payments), ALWAYS prefers live keys
 * (`STRIPE_SECRET_KEY` `sk_live_...` or `STRIPE_LIVE_API_KEY`) BEFORE falling
 * back to sandbox keys — fixing the bug where sandbox was accidentally chosen
 * ahead of live.
 */
export function resolveActiveStripeCreds(): ActiveStripeCreds | null {
  const wanted = desiredStripeMode();
  const direct = stripeDirectKey();
  const lovableKey = process.env["LOVABLE_API_KEY"]?.trim() || null;
  const liveGatewayKey = process.env["STRIPE_LIVE_API_KEY"]?.trim() || null;
  const sandboxGatewayKey = process.env["STRIPE_SANDBOX_API_KEY"]?.trim() || null;

  if (wanted === "live") {
    if (direct && direct.mode === "live") {
      return { kind: "direct", secretKey: direct.key, mode: "live" };
    }
    if (lovableKey && liveGatewayKey) {
      return { kind: "gateway", connectionKey: liveGatewayKey, lovableKey, mode: "live" };
    }
    if (direct) {
      return { kind: "direct", secretKey: direct.key, mode: direct.mode };
    }
    if (lovableKey && sandboxGatewayKey) {
      return { kind: "gateway", connectionKey: sandboxGatewayKey, lovableKey, mode: "sandbox" };
    }
    return null;
  }

  // wanted === "sandbox"
  if (direct && direct.mode === "sandbox") {
    return { kind: "direct", secretKey: direct.key, mode: "sandbox" };
  }
  if (lovableKey && sandboxGatewayKey) {
    return { kind: "gateway", connectionKey: sandboxGatewayKey, lovableKey, mode: "sandbox" };
  }
  if (direct) {
    return { kind: "direct", secretKey: direct.key, mode: direct.mode };
  }
  if (lovableKey && liveGatewayKey) {
    return { kind: "gateway", connectionKey: liveGatewayKey, lovableKey, mode: "live" };
  }
  return null;
}

export function isServerStripeConfigured(): boolean {
  return Boolean(resolveActiveStripeCreds());
}

export async function stripeApi(
  path: string,
  params: Record<string, string>,
  method: "POST" | "GET" = "POST",
): Promise<Record<string, unknown>> {
  const creds = resolveActiveStripeCreds();
  if (!creds) throw new Error("Stripe is not configured on this server.");

  const body = new URLSearchParams(params).toString();
  const base = creds.kind === "direct" ? STRIPE_API : GATEWAY_STRIPE_API;
  const url =
    method === "GET" ? (body ? `${base}/${path}?${body}` : `${base}/${path}`) : `${base}/${path}`;

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Stripe-Version": STRIPE_API_VERSION,
  };
  if (creds.kind === "direct") {
    headers["Authorization"] = `Bearer ${creds.secretKey}`;
  } else {
    headers["Authorization"] = `Bearer ${creds.connectionKey}`;
    headers["X-Connection-Api-Key"] = creds.connectionKey;
    headers["Lovable-API-Key"] = creds.lovableKey;
  }

  const res = await fetch(url, {
    method,
    headers,
    ...(method === "POST" ? { body } : {}),
  });

  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const error = json["error"] as Record<string, unknown> | undefined;
    const rawMsg = String(error?.["message"] ?? `Stripe error ${res.status}`);
    if (
      creds.mode !== desiredStripeMode() &&
      /No such PaymentMethod|No such token|similar object exists in live mode|similar object exists in test mode/i.test(
        rawMsg,
      )
    ) {
      throw new Error(
        `Server Stripe credentials are in ${creds.mode} mode while checkout is in ${desiredStripeMode()} mode. Set STRIPE_LIVE_API_KEY or STRIPE_SECRET_KEY (sk_live_...) to enable real payments.`,
      );
    }
    throw new Error(rawMsg);
  }
  return json;
}

export type StripeCardSummary = { last4: string; brand: string; expMonth: number; expYear: number };
export const EMPTY_STRIPE_CARD: StripeCardSummary = {
  last4: "0000",
  brand: "CARD",
  expMonth: 0,
  expYear: 0,
};

export function extractStripeCardSummary(pm: Record<string, unknown>): StripeCardSummary {
  const card = (pm["card"] as Record<string, unknown> | undefined) ?? {};
  return {
    last4: String(card["last4"] ?? "0000"),
    brand: String(card["brand"] ?? "card").toUpperCase(),
    expMonth: Number(card["exp_month"] ?? 0) || 0,
    expYear: Number(card["exp_year"] ?? 0) || 0,
  };
}

export async function stripePaymentMethodFromToken(
  token: string,
): Promise<Record<string, unknown>> {
  if (!/^(tok|pm)_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error("Invalid Stripe payment token");
  }
  if (token.startsWith("pm_")) {
    return stripeApi(`payment_methods/${token}`, {}, "GET");
  }
  return stripeApi("payment_methods", { type: "card", "card[token]": token });
}
