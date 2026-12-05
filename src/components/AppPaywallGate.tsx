import { useEffect, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { planInForce, SUBSCRIPTION_EVENT } from "@/lib/subscriptions";
import { TRIAL_EVENT } from "@/lib/trial";
import { appPaywallAllows } from "@/lib/appPaywall";

/** Whole-app paywall: nothing can be watched without an active plan. */
export function AppPaywallGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [plan, setPlan] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const read = () => setPlan(planInForce(auth.handle));
    read();
    window.addEventListener(SUBSCRIPTION_EVENT, read);
    window.addEventListener(TRIAL_EVENT, read);
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener(SUBSCRIPTION_EVENT, read);
      window.removeEventListener(TRIAL_EVENT, read);
      window.removeEventListener("focus", read);
    };
  }, [auth.handle]);

  if (plan === undefined || !auth.ready) return <>{children}</>;
  if (appPaywallAllows({ pathname, isAdmin: auth.isAdmin, plan })) return <>{children}</>;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-black px-6 text-center text-white">
      <h1 className="text-2xl font-bold">Subscribe to watch Coolerup</h1>
      <p className="max-w-sm text-sm text-white/70">
        Everything on Coolerup is included with a subscription, starting at $7.99/month.
      </p>
      {auth.user ? (
        <Button asChild size="lg">
          <Link to="/paywall">See plans</Link>
        </Button>
      ) : (
        <Button size="lg" onClick={() => void auth.signIn()}>
          Sign in to subscribe
        </Button>
      )}
    </main>
  );
}
