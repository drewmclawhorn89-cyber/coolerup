# Real Google Pay setup

Coolerup takes money two ways: a card typed into Stripe Elements (see
`STRIPE_SETUP.md`) or a card already saved in the buyer's Google Wallet through
Google Pay. The Google Pay path shows Google's own payment sheet, which lists
**only the cards already saved in their Google Wallet**. If the buyer has no
wallet card, the sheet tells them so and nothing is charged.

Two things have to be true for that to work:

1. **Google** knows this site as a merchant (Google Pay Business Console).
2. **A payment processor** is configured on the server so the token Google hands
   the browser can actually be captured.

If either half is missing the app fails closed: the Google Pay button never
appears, `paymentStatus` reports `googlePayConfigured: false`, and no paid
content is unlocked. Stripe card checkout is independent of this and keeps
working on its own. That is deliberate — the old build used a placeholder
`example` gateway and looked like it worked while charging nothing.

---

## 1. Register the merchant with Google

1. Go to the [Google Pay Business Console](https://pay.google.com/business/console)
   and sign in with the business Google account.
2. Create a merchant and complete business verification (legal name, address,
   website, support contact).
3. Add the production origin (`https://coolerup.com`, plus any other production
   hostnames) under **Google Pay API → Integrate your website**.
4. Copy the **Merchant ID** (`merchant:...`). This is
   `VITE_GOOGLE_PAY_MERCHANT_ID`.

Google only returns real wallet cards in `PRODUCTION`. In `TEST` the sheet shows
Google's fake test cards, which is exactly what we do not want in production.
This code therefore reports `PRODUCTION` only once the merchant id, gateway and
gateway merchant id are all present.

## 2. Pick a processor

Only two adapters are implemented today. Pick one and set
`GOOGLE_PAY_PROCESSOR` to its name.

### Square

1. Create a Square developer application at
   [developer.squareup.com](https://developer.squareup.com/apps).
2. Copy the **access token** for the environment you want (sandbox or
   production) → `SQUARE_ACCESS_TOKEN`.
3. Copy the **location id** of the location that should receive the money →
   `SQUARE_LOCATION_ID`. This is also the value Google Pay tokenizes for, so it
   goes in `VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID`.
4. In the Google Pay Business Console, add `square` as the gateway.
5. Set `VITE_GOOGLE_PAY_GATEWAY=square`.
6. Set `SQUARE_ENVIRONMENT=sandbox` while testing and `production` (or leave it
   unset) for live money.

Server calls used:

- `POST https://connect.squareup.com/v2/payments` with `source_id` = the Google
  Pay token, `autocomplete: true`, and an idempotency key derived from the token.
- `POST /v2/customers` and `POST /v2/customers/{id}/cards` for the "save a card
  for the free trial" flow. That path never calls `/v2/payments`, so a trial
  saves the card without taking money.

### Adyen

1. Create an Adyen account and a merchant account.
2. Generate an API key with the Checkout role → `ADYEN_API_KEY`.
3. Copy the merchant account name → `ADYEN_MERCHANT_ACCOUNT`. This is also the
   value Google Pay tokenizes for, so it goes in
   `VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID`.
4. In the Adyen Customer Area, enable **Google Pay** as a payment method.
5. In the Google Pay Business Console, add `adyen` as the gateway.
6. Set `VITE_GOOGLE_PAY_GATEWAY=adyen`.
7. Set `ADYEN_ENVIRONMENT=test` while testing and `live` for real money.

Server call used: `POST /payments` on `checkout-test.adyen.com` or
`checkout-live.adyen.com` with
`paymentMethod: { type: "googlepay", googlePayToken }`.

## 3. Environment variables

Public values (safe in the browser, prefixed `VITE_`):

| Variable | Meaning |
| --- | --- |
| `VITE_GOOGLE_PAY_MERCHANT_ID` | `merchant:...` id from the Google Pay Business Console |
| `VITE_GOOGLE_PAY_GATEWAY` | `square` or `adyen` |
| `VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID` | Square location id / Adyen merchant account |

Secrets (server only, never `VITE_`):

| Variable | Meaning |
| --- | --- |
| `GOOGLE_PAY_PROCESSOR` | `square` or `adyen`; must match `VITE_GOOGLE_PAY_GATEWAY` |
| `SQUARE_ACCESS_TOKEN` | Square access token |
| `SQUARE_LOCATION_ID` | Square location id |
| `SQUARE_ENVIRONMENT` | `sandbox` or `production` |
| `SQUARE_API_VERSION` | optional, defaults to `2024-06-04` |
| `ADYEN_API_KEY` | Adyen Checkout API key |
| `ADYEN_MERCHANT_ACCOUNT` | Adyen merchant account |
| `ADYEN_ENVIRONMENT` | `test` or `live` |
| `ADYEN_API_VERSION` | optional, defaults to `v71` |

Set them in the hosting provider's environment settings. `.env.example` only
contains blank placeholders.

## 4. Verify

1. Deploy with the variables above.
2. Open any paid sheet. The Google Pay button should appear.
3. `paymentStatus` (server function) should return
   `googlePayConfigured: true` and `googlePayProcessor.configured: true`.
4. Pay with a real wallet card in production. The charge should appear in the
   Square Dashboard or Adyen Customer Area, and only then should the purchase,
   coins, gift card, membership or subscription be granted.
5. If the sheet never opens, check `missingGooglePayConfig()` — it lists the
   exact public variables that are missing.

## 5. How the money path works

```
browser: Google Pay sheet  ->  token (opaque, single use)
        |
        v
server: chargeGooglePayToken()  ->  Square /v2/payments  or  Adyen /payments
        |                                   |
        |  processor confirms capture       |  decline
        v                                   v
grant purchase / coins / gift card      return "That card was declined"
```

The server function is the only place a token becomes money. It:

- refuses to run when the processor is not configured,
- rejects non-positive or non-integer amounts,
- hashes the token and refuses to capture the same token twice,
- only grants the entitlement after the processor reports a completed or
  authorised payment.

## 6. What was removed

- `src/components/PaymentMethodForm.tsx` (hand-typed card numbers) — deleted.
- The `example` gateway and `exampleGatewayMerchantId` fallback — rejected by
  `src/lib/googlepayConfig.ts` and guarded by tests.
- `existingPaymentMethodRequired: false` — now `true`, so Google only offers
  cards already in the buyer's wallet.

`src/test/googlepay-real.test.ts` enforces all three at the source level, so the
placeholder cannot come back unnoticed.
