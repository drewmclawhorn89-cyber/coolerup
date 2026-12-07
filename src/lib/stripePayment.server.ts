import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";
import { DEFAULT_STRIPE_PUBLISHABLE_KEY } from "@/lib/stripePublishableKey";

const STRIPE_API = "https://api.stripe.com/v1";
const GATEWAY_STRIPE_API = "https://connector-gateway.lovable.dev/stripe/v1";

export type ActiveStripeCreds =
  | { kind: "direct"; secretKey: string; mode: "live" | "sandbox" }
  | { kind: "gateway"; connectionKey: string; lovableKey: string; mode: "live" | "sandbox" };

const PUBLISHABLE_ENV_NAMES = [
  "STRIPE_PUBLISHABLE_KEY",
  "PAYMENTS_CLIENT_TOKEN",
  "VITE_PAYMENTS_CLIENT_TOKEN",
  "VITE_STRIPE_PUBLISHABLE_KEY",
  "VITE_GOOGLE_PAY_STRIPE_PUBLISHABLE_KEY",
] as const;

function configuredPublishableKeys(): string[] {
  const keys: string[] = [];
  for (const keyName of PUBLISHABLE_ENV_NAMES) {
    const raw = process.env[keyName]?.trim();
    if (raw && raw.startsWith("pk_")) keys.push(raw);
  }
  return keys;
}

function stripeDirectKey(): { key: string; mode: "live" | "sandbox" } | null {
  const raw = process.env["STRIPE_SECRET_KEY"]?.trim();
  if (!raw || !raw.startsWith("sk_")) return null;
  return {
    key: raw,
    mode: raw.startsWith("sk_live_") ? "live" : "sandbox",
  };
}

function hasLiveServerCreds(): boolean {
  const direct = stripeDirectKey();
  if (direct?.mode === "live") return true;
  return Boolean(process.env["LOVABLE_API_KEY"]?.trim() && process.env["STRIPE_LIVE_API_KEY"]?.trim());
}

function hasSandboxServerCreds(): boolean {
  const direct = stripeDirectKey();
  if (direct?.mode === "sandbox") return true;
  return Boolean(
    process.env["LOVABLE_API_KEY"]?.trim() && process.env["STRIPE_SANDBOX_API_KEY"]?.trim(),
  );
}

/**
 * Resolves whether this deployment expects sandbox (`pk_test_`) or real live
 * (`pk_live_`) Stripe transactions. Honors an explicit `pk_test_`/`pk_live_`
 * env var first; otherwise infers from whichever server Stripe key is configured.
 */
export function desiredStripeMode(): "live" | "sandbox" {
  const configured = configuredPublishableKeys();
  if (configured.some((k) => k.startsWith("pk_test_")) && !configured.some((k) => k.startsWith("pk_live_"))) {
    return "sandbox";
  }
  if (configured.some((k) => k.startsWith("pk_live_"))) {
    return "live";
  }
  if (hasLiveServerCreds()) return "live";
  if (hasSandboxServerCreds()) return "sandbox";
  return "live";
}

/**
 * Resolves the best Stripe publishable key (`pk_...`) for the browser,
 * preferring an explicit env var whose mode matches `preferredMode`.
 */
export function resolveRuntimePublishableKey(preferredMode?: "live" | "sandbox"): string {
  const envKeys = configuredPublishableKeys();
  if (preferredMode) {
    const prefix = preferredMode === "live" ? "pk_live_" : "pk_test_";
    const matched = envKeys.find((k) => k.startsWith(prefix));
    if (matched) return matched;
    if (preferredMode === "live" && DEFAULT_STRIPE_PUBLISHABLE_KEY.startsWith("pk_live_")) {
      return DEFAULT_STRIPE_PUBLISHABLE_KEY;
    }
  }
  return envKeys[0] ?? DEFAULT_STRIPE_PUBLISHABLE_KEY;
}

/**
 * Picks the active Stripe server credentials matching `desiredStripeMode()`.
 *
 * When in live mode, ALWAYS prefers live keys (`STRIPE_SECRET_KEY` `sk_live_...`
 * or `STRIPE_LIVE_API_KEY`) BEFORE falling back to sandbox keys.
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

export type PublicStripeConfig = {
  configured: boolean;
  mode: "live" | "sandbox" | "none";
  publishableKey: string;
  keyModeMismatch: boolean;
  venmoConfigured: boolean;
  cashappHandle: string | null;
  paypalHandle: string | null;
};

function sanitizeCashAppHandle(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^\$+/, "");
  return /^[A-Za-z][A-Za-z0-9_]{0,19}$/.test(cleaned) ? cleaned : null;
}

function sanitizePayPalHandle(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^@+/, "");
  return /^[A-Za-z0-9._-]{2,40}$/.test(cleaned) ? cleaned : null;
}

/** Safe public payment configuration returned to the browser (never contains secret keys). */
export function resolvePublicStripeConfig(): PublicStripeConfig {
  const creds = resolveActiveStripeCreds();
  const mode = creds ? creds.mode : "none";
  const publishableKey = creds ? resolveRuntimePublishableKey(creds.mode) : resolveRuntimePublishableKey();
  const pkMode = publishableKey.startsWith("pk_test_")
    ? "sandbox"
    : publishableKey.startsWith("pk_live_")
      ? "live"
      : "none";
  const keyModeMismatch = Boolean(creds && pkMode !== "none" && pkMode !== creds.mode);
  const venmoRecipient = (process.env["VENMO_RECIPIENT"] || "Drew-McLawhorn-2").trim();

  return {
    configured: Boolean(creds),
    mode,
    publishableKey,
    keyModeMismatch,
    venmoConfigured: Boolean(venmoRecipient),
    cashappHandle: sanitizeCashAppHandle(process.env["CASHAPP_HANDLE"]),
    paypalHandle: sanitizePayPalHandle(process.env["PAYPAL_HANDLE"]),
  };
}

export async function stripeApi(
  path: string,
  params: Record<string, string>,
  method: "POST" | "GET" = "POST",
): Promise<Record<string, unknown>> {
  const creds = resolveActiveStripeCreds();
  if (!creds) {
    throw new Error(
      "Stripe is not configured on this server. Set STRIPE_SECRET_KEY (sk_live_... or sk_test_...) in your server environment.",
    );
  }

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
    if (/No such PaymentMethod|No such token/i.test(rawMsg)) {
      const pk = resolveRuntimePublishableKey(creds.mode);
      const pkMode = pk.startsWith("pk_test_") ? "sandbox" : "live";
      if (creds.mode !== pkMode) {
        throw new Error(
          `Stripe key mode mismatch: server is using ${creds.mode} credentials while browser is using a ${pkMode} publishable key. Set matching STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY.`,
        );
      }
      throw new Error(
        `Stripe account mismatch (${rawMsg}): the browser publishable key does not belong to the connected server Stripe account. Set STRIPE_PUBLISHABLE_KEY or VITE_STRIPE_PUBLISHABLE_KEY to match your server Stripe key.`,
      );
    }
    if (
      creds.mode !== desiredStripeMode() &&
      /similar object exists in live mode|similar object exists in test mode/i.test(rawMsg)
    ) {
      throw new Error(
        `Server Stripe credentials are in ${creds.mode} mode while checkout is in ${desiredStripeMode()} mode. Set matching Stripe keys.`,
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
