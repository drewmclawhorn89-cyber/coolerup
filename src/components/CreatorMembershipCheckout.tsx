import { useCallback, useMemo, useRef, useState } from "react";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { useServerFn } from "@tanstack/react-start";
import { createCreatorCheckout, confirmCreatorCheckout } from "@/lib/creatorMembership.functions";
import { membershipEnvironment } from "@/lib/creatorMembership";
const token = import.meta.env["VITE_PAYMENTS_CLIENT_TOKEN"];
const stripe = token ? loadStripe(token) : null;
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
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (!stripe) return <p>Payment setup is not complete.</p>;
  return (
    <EmbeddedCheckoutProvider stripe={stripe} options={options}>
      <EmbeddedCheckout />
    </EmbeddedCheckoutProvider>
  );
}
