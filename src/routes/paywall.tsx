import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
import { SubscriptionsPanel } from "@/components/SubscriptionsPanel";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

export const Route = createFileRoute("/paywall")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Coolerup Subscriptions — Plus, Pro, VIP, 4K & 8K" },
      {
        name: "description",
        content: "Compare Plus, Pro, VIP, and standalone 4K and 8K subscriptions. Start every 30-day free trial without entering payment information.",
      },
      { name: "robots", content: "index, follow, max-image-preview:large" },
      { property: "og:title", content: "Coolerup Subscriptions — Plus, Pro, VIP, 4K & 8K" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:description", content: "Standalone 4K and 8K plans, Plus, Pro, VIP, and no-payment 30-day free trials." },
    ],
  }),
  component: PaywallPage,
});

function PaywallPage() {
  const auth = useAuth();

  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl bg-black px-4 pb-24 pt-4 text-white">
      <header className="mb-4 flex items-center gap-3">
        <Button asChild variant="ghost" size="icon" aria-label="Back">
          <Link to="/">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-lg font-bold text-white">
            <Sparkles className="h-5 w-5 text-white" />
            Plans
          </h1>
          <p className="text-xs text-white/70">
            Compare Plus, Pro, VIP, standalone 4K, and standalone 8K subscriptions.
            Every free trial starts with one click and does not require payment information.
          </p>
        </div>
      </header>

      <SubscriptionsPanel handle={auth.handle} userId={auth.user?.id} onSignIn={auth.signIn} />

      <p className="mt-2 px-4 text-center text-xs text-white/60">
        Codes are case-insensitive. Each code can only be redeemed once per account.
      </p>
    </main>
  );
}
