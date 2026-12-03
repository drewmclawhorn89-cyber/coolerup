import { useCallback, useMemo, useRef, useState } from "react";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { createCreatorCheckout, confirmCreatorCheckout } from "@/lib/creatorMembership.functions";
import { membershipEnvironment, paymentsClientToken } from "@/lib/creatorMembership";

let cachedStripePromise: Promise<Stripe | null> | null = null;
function getStripePromise(): Promise<Stripe | null> | null {
  const token = paymentsClientToken();
  if (!token) return null;
  if (!cachedStripePromise) cachedStripePromise = loadStripe(token);
  return cachedStripePromise;
}

export function CreatorMembershipCheckout({
  creatorId,
  onComplete,
}: {
  creatorId: string;
  onComplete: () => void;
}) {
  const create = useServerFn(createCreatorCheckout);
  const confirm = useServerFn(confirmCreatorCheckout);
  const session = useRef("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const stripe = useMemo(() => getStripePromise(), []);

  const fetchClientSecret = useCallback(async () => {
    const env = membershipEnvironment();
    if (!env) throw new Error("Payment setup is not complete");
    const result = await create({ data: { creatorId, environment: env } });
    if ("error" in result) {
      setError(result.error);
      throw new Error(result.error);
    }
    session.current = result.sessionId;
    return result.clientSecret;
  }, [create, creatorId]);

  const completed = useCallback(async () => {
    const environment = membershipEnvironment();
    if (!environment || !session.current) return;
    const result = await confirm({ data: { sessionId: session.current, environment } });
    if ("error" in result) setError(result.error);
    else if ("ok" in result) onComplete();
    else setError("Payment is still processing. Refresh your membership shortly.");
  }, [confirm, onComplete]);

  const options = useMemo(
    () => ({ fetchClientSecret, onComplete: () => void completed() }),
    [fetchClientSecret, completed],
  );

  if (error) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            session.current = "";
            setError("");
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!stripe)
    return <p className="text-sm text-muted-foreground">Payment setup is not complete.</p>;
  return (
    <EmbeddedCheckoutProvider key={attempt} stripe={stripe} options={options}>
      <EmbeddedCheckout />
    </EmbeddedCheckoutProvider>
  );
}
