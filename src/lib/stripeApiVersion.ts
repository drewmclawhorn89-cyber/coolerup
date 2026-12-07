/**
 * The Stripe API version every server call pins.
 *
 * Kept in its own module (no `stripe` SDK import) so the raw-`fetch` callers in
 * `payments.functions.ts`, `coins.functions.ts`, `giftcards.functions.ts` and
 * `subscriptionGiftCards.functions.ts` can share it without dragging the SDK
 * into their module graph.
 *
 * This must match the version the installed `stripe` SDK was built against
 * (see `apiVersion.js` inside the stripe package). A split-brain version — some
 * calls on `2024-06-20`, webhooks parsed as if they were `2026-03-25.dahlia` —
 * is exactly how the invoice renewal webhook ended up reading a field that did
 * not exist in the payload it was actually receiving.
 */
export const STRIPE_API_VERSION = "2026-03-25.dahlia" as const;
