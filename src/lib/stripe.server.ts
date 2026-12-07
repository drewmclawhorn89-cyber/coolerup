import Stripe from "stripe";

const getEnv = (key: string): string => {
  const value = process.env[key];
  if (!value) throw new Error(`${key} is not configured`);
  return value;
};

export type StripeEnv = "sandbox" | "live";

const GATEWAY_STRIPE_BASE = "https://connector-gateway.lovable.dev/stripe";

/**
 * The Stripe API version every server call pins. Re-exported from
 * `@/lib/stripeApiVersion` so the SDK client here and the raw-`fetch` callers
 * in the `.functions.ts` modules can never drift apart.
 */
export { STRIPE_API_VERSION as API_VERSION } from "@/lib/stripeApiVersion";
import { STRIPE_API_VERSION } from "@/lib/stripeApiVersion";

function gatewayConfigured(env: StripeEnv): boolean {
  const key =
    env === "sandbox" ? process.env["STRIPE_SANDBOX_API_KEY"] : process.env["STRIPE_LIVE_API_KEY"];
  return Boolean(key && process.env["LOVABLE_API_KEY"]);
}

function directKeyForEnv(env: StripeEnv): string | null {
  const key = process.env["STRIPE_SECRET_KEY"]?.trim();
  if (!key) return null;
  if (env === "sandbox" && key.startsWith("sk_test_")) return key;
  if (env === "live" && key.startsWith("sk_live_")) return key;
  return null;
}

export function isStripeEnvConfigured(env: StripeEnv): boolean {
  return gatewayConfigured(env) || Boolean(directKeyForEnv(env));
}

export function getConnectionApiKey(env: StripeEnv): string {
  return env === "sandbox" ? getEnv("STRIPE_SANDBOX_API_KEY") : getEnv("STRIPE_LIVE_API_KEY");
}

export function createStripeClient(env: StripeEnv): Stripe {
  if (gatewayConfigured(env)) {
    const connectionApiKey = getConnectionApiKey(env);
    const lovableApiKey = getEnv("LOVABLE_API_KEY");
    return new Stripe(connectionApiKey, {
      apiVersion: STRIPE_API_VERSION,
      httpClient: Stripe.createFetchHttpClient((input, init) => {
        const stripeUrl = input instanceof Request ? input.url : input.toString();
        const gatewayUrl = stripeUrl.replace("https://api.stripe.com", GATEWAY_STRIPE_BASE);
        return fetch(gatewayUrl, {
          ...init,
          headers: {
            ...Object.fromEntries(
              new Headers(
                init?.headers ?? (input instanceof Request ? input.headers : undefined),
              ).entries(),
            ),
            "X-Connection-Api-Key": connectionApiKey,
            "Lovable-API-Key": lovableApiKey,
          },
        });
      }),
    });
  }

  const directKey = directKeyForEnv(env);
  if (directKey) {
    return new Stripe(directKey, {
      apiVersion: STRIPE_API_VERSION,
    });
  }

  // Trigger the standard missing-env error when neither gateway nor direct key is configured.
  getConnectionApiKey(env);
  return new Stripe(getEnv("LOVABLE_API_KEY"), { apiVersion: STRIPE_API_VERSION });
}

export function getStripeErrorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const stripeError = error as {
      message?: string;
      type?: string;
      code?: string;
      decline_code?: string;
      param?: string;
      requestId?: string;
      raw?: {
        message?: string;
        type?: string;
        code?: string;
        decline_code?: string;
        param?: string;
        requestId?: string;
      };
    };
    const message = stripeError.raw?.message ?? stripeError.message;
    if (message) {
      const details = [
        stripeError.raw?.type ?? stripeError.type,
        stripeError.raw?.code ?? stripeError.code,
        stripeError.raw?.decline_code ?? stripeError.decline_code,
        stripeError.raw?.param ?? stripeError.param,
        stripeError.raw?.requestId ?? stripeError.requestId,
      ].filter(Boolean);
      return details.length ? `${message} (${details.join(", ")})` : message;
    }
  }
  return "Stripe request failed";
}

export async function verifyCreatorWebhook(
  request: Request,
  env: StripeEnv,
): Promise<Stripe.Event> {
  const signature = request.headers.get("stripe-signature");
  if (!signature) throw new Error("Missing signature");
  const primaryEnvKey =
    env === "sandbox" ? "PAYMENTS_SANDBOX_WEBHOOK_SECRET" : "PAYMENTS_LIVE_WEBHOOK_SECRET";
  const secret = process.env[primaryEnvKey] || process.env["STRIPE_WEBHOOK_SECRET"];
  if (!secret) throw new Error(`${primaryEnvKey} is not configured`);
  const stripe = createStripeClient(env);
  return stripe.webhooks.constructEventAsync(
    await request.text(),
    signature,
    secret,
    300,
    Stripe.createSubtleCryptoProvider(),
  );
}
