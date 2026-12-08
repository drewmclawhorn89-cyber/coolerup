# Stripe card payments

Coolerup charges cards through Stripe. This replaced the old Venmo flow, which
could not confirm a payment on the server and let people "pay" without money
actually moving. Stripe is now the card rail for every purchase:

| What is being bought | Server function | Price resolved from |
| --- | --- | --- |
| Plus / Pro / VIP subscription | `createStripeIntent` (`purpose: "plan"`) | `PLANS` |
| Coin packs (feed + LIVE) | `createStripeIntent` (`purpose: "coins"`) | `COIN_PACKS` |
| Retail gift cards | `createStripeIntent` (`purpose: "giftcard"`) | `giftCardPriceCents` |
| Subscription gift cards | `createStripeIntent` (`purpose: "subscription_gift"`) | `subscriptionGiftPriceCents` |
| Creator channel membership | `createStripeIntent` (`purpose: "membership"`) | `creatorMembershipPriceCents` |
| Paid videos | `createStripeIntent` (`purpose: "video"`) | `paidVideoPriceCents` |
| Free-trial card on file | `createStripeTrialSetup` (SetupIntent) | n/a |

Google Pay remains available as a second rail. See `GOOGLE_PAY_SETUP.md`.

---

## How the money path works

The browser is never trusted with either the amount or the outcome.

1. **The server decides the price.** `createStripeIntent` looks the item up in
   the server catalogue and creates a `PaymentIntent` for that amount. The
   client only sends an id (`planId`, `packId`, `cardId`, `videoId`, …), never a
   price. A tampered request cannot buy a $50 item for $1.
2. **The card is entered inside Stripe's iframe.** `StripeCardForm` mounts
   Stripe Elements with the `clientSecret`. The card number never touches
   Coolerup's code, servers, or logs.
3. **The server asks Stripe what happened.** `confirmStripePurchase` calls
   `paymentIntents.retrieve` and only grants the entitlement when Stripe reports
   `status: "succeeded"`. It then re-resolves the price from the catalogue and
   compares it with `intent.amount`, so a mismatched intent is refused.
4. **Each intent is single-use.** A `PaymentIntent` that already granted an
   entitlement is remembered in-process and refused on a second attempt, so a
   replayed id cannot unlock anything twice.
5. **Fail closed.** If the server has no Stripe credential at all, no intent is
   created and the purchase fails with "Card payments aren't set up yet". If
   Stripe is unreachable, the purchase fails with "Payment did not go through"
   instead of granting content.

## 1. Get the keys

In the [Stripe Dashboard](https://dashboard.stripe.com/apikeys):

- **Publishable key** (`pk_test_…` or `pk_live_…`) → `VITE_STRIPE_PUBLISHABLE_KEY`
- **Secret key** (`sk_test_…` or `sk_live_…`) → `STRIPE_SECRET_KEY`

`VITE_` values are inlined into the browser bundle and are public. The secret key
must only ever live in the hosting environment (Vercel/Netlify/etc. environment
variables), never in `.env.example`, never in a commit.

Start with the **test** keys. Test mode accepts Stripe's test cards and moves no
real money.

## 2. Environment variables

```
STRIPE_SECRET_KEY=sk_test_...
VITE_STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...   # optional, see below
```

`stripeStatus()` (server) and `missingStripeConfig()` (client) report what is
missing.

### Transports

The server can reach Stripe two ways, and either one is enough:

| Transport | Required variables | Notes |
| --- | --- | --- |
| `direct` | `STRIPE_SECRET_KEY` | Raw `fetch` to `api.stripe.com`. Preferred. |
| `gateway` | `LOVABLE_API_KEY` + `STRIPE_LIVE_API_KEY` (or `STRIPE_SANDBOX_API_KEY`) | Requests go through the managed Stripe connector at `connector-gateway.lovable.dev`. Used on hosts that inject the connector instead of a raw secret key. |

`activeStripeCreds()` picks the direct key first and falls back to the
connector. `stripeStatus().transport` tells you which one is live.

Both transports go through one function, `stripeRequest()`, which uses plain
`fetch` with form-encoded bodies. The Stripe Node SDK is **not** on the runtime
path: a dynamic `import("stripe")` inside a bundled serverless function can fail
in ways the browser can never observe, and the SDK silently accepts a mismatched
`apiVersion`, so drift goes unnoticed. Requests instead send an explicit
`Stripe-Version` header pinned by `STRIPE_API_VERSION` in
`src/lib/stripe.server.ts`. A test reads
`node_modules/stripe/esm/apiVersion.js` and fails if the pinned version drifts
from the installed SDK, so upgrading Stripe forces a deliberate decision.

Failures are logged server-side with transport, method, path and status, and
classified as `auth` (401/403), `api` (a Stripe error message) or `network`
(no connection). The buyer sees an actionable sentence instead of a generic
"try again".

### The built-in publishable key

`src/lib/stripeConfig.ts` ships a `DEFAULT_STRIPE_PUBLISHABLE_KEY` (`pk_live_…`)
so the card form renders on a host with no environment variables at all. A
publishable key is public by design — it is already inlined into every browser
bundle — so this is not a secret. It is only a fallback: set
`VITE_STRIPE_PUBLISHABLE_KEY` to override it, and it is never used to charge
anything on its own. A `pk_` key cannot move money without the matching server
credential, and no `sk_` key has ever been committed to this repository.

## 3. Test cards

| Card number | Result |
| --- | --- |
| `4242 4242 4242 4242` | succeeds |
| `4000 0025 0000 3155` | requires 3-D Secure authentication |
| `4000 0000 0000 9995` | declined (insufficient funds) |
| `4000 0000 0000 0002` | declined (generic) |

Any future expiry date and any CVC work in test mode.

## 4. Webhooks (optional but recommended)

The purchase flow confirms with Stripe synchronously, so webhooks are not
required to grant content. They are useful for reconciliation, refunds, and
asynchronous payment methods that settle later.

1. Add an endpoint in **Developers → Webhooks** pointing at your deployment.
2. Subscribe to `payment_intent.succeeded` and `payment_intent.payment_failed`.
3. Copy the signing secret into `STRIPE_WEBHOOK_SECRET`.

## 5. Going live

1. Complete Stripe business activation.
2. Set `STRIPE_SECRET_KEY=sk_live_…` (or the connector's live key) and
   `VITE_STRIPE_PUBLISHABLE_KEY=pk_live_…` in the hosting environment.
3. Redeploy so the new `VITE_` key is baked into the bundle.
4. Run one real low-value purchase and confirm it appears in the Stripe
   Dashboard, then refund it.

## Files

- `src/lib/stripeConfig.ts` — public config, fallback publishable key, `stripeConfigured()`
- `src/lib/stripe.server.ts` — dual transport (direct / connector), intent creation, verification
- `src/lib/stripe.functions.ts` — authenticated server functions, price resolution
- `src/lib/stripePurchases.functions.ts` — fulfilment (grants coins, plans, gift cards, …)
- `src/components/StripeCardForm.tsx` — Stripe Elements checkout button
