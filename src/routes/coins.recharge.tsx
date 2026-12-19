import { ManualVenmoButton } from "@/components/ManualVenmoButton";
import { useAuth } from "@/hooks/useAuth";
import { COIN_PACKS, usdFromCents, useCoins, type CoinPack } from "@/lib/coins";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Check, Coins, Lock, Sparkles, X } from "lucide-react";
import { useState } from "react";

export const Route = createFileRoute("/coins/recharge")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Recharge coins — Coolerup" },
      { name: "description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:title", content: "Recharge coins — Coolerup" },
      { property: "og:description", content: "Buy Coolerup coins to send LIVE gifts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: RechargePage,
});

type PayMethod = "card" | "gpay";

function RechargePage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const wallet = useCoins(auth.user?.id);
  const [selected, setSelected] = useState<CoinPack | null>(null);
  const [error, setError] = useState<string | null>(null);

  const goBackToFeed = () => {
    void navigate({ to: "/" });
  };

  return (
    <div className="mx-auto min-h-dvh w-full max-w-lg bg-black pb-24 text-white">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-white/15 bg-black px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back"
            onClick={goBackToFeed}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="font-display text-lg font-extrabold text-white">Recharge coins</h1>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={goBackToFeed}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-black text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="space-y-5 px-4 pt-4">
        <section className="rounded-3xl bg-gradient-to-br from-[#fe2c55] to-[#7a1030] p-5 text-white shadow-lg">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/75">
            Your balance
          </p>
          <p className="mt-1 flex items-baseline gap-2 font-display text-4xl font-extrabold text-white">
            {wallet.balance == null ? "—" : wallet.balance.toLocaleString()}
            <span className="text-xl">🪙</span>
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white/80">
            <span>
              {auth.user
                ? "Coins save to your account across devices. 100 coins = 50 diamonds for the streamer."
                : "Sign in to buy coins."}
            </span>
            <a
              href="/wallet"
              className="font-bold text-white underline underline-offset-4 hover:text-white/90"
            >
              Balance &amp; cash out
            </a>
          </div>
        </section>

        {
          <>
            <section className="space-y-3">
              {COIN_PACKS.map((pack) => {
                const isSelected = selected?.id === pack.id;
                return (
                  <button
                    key={pack.id}
                    type="button"

                    onClick={() => {
                      setError(null);
                      setSelected(isSelected ? null : pack);
                    }}
                    className={`flex w-full items-center gap-4 rounded-2xl border bg-black p-4 text-left text-white disabled:opacity-60 ${
                      isSelected ? "border-white" : "border-white/20"
                    }`}
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-400">
                      <Coins className="h-6 w-6" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 font-extrabold text-white">
                        {pack.label}
                        {pack.badge && (
                          <span className="rounded-full bg-[#fe2c55] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                            {pack.badge}
                          </span>
                        )}
                      </span>
                      <span className="text-sm text-white/70">
                        {usdFromCents(pack.cents)} one-time
                      </span>
                    </span>
                    <span className="rounded-full bg-[#fe2c55] px-4 py-2 text-xs font-extrabold text-white">
                      {isSelected ? "Selected" : "Buy"}
                    </span>
                  </button>
                );
              })}
            </section>

            {selected && (
              <section className="space-y-3 rounded-2xl border border-white/20 bg-black p-4">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-white/70">{selected.label}</span>
                  <span className="font-display text-lg font-extrabold text-white">
                    {usdFromCents(selected.cents)}
                  </span>
                </div>

                {!auth.user ? (
                  <button
                    type="button"
                    onClick={() => void auth.signIn()}
                    className="h-11 w-full rounded-xl border border-white bg-black text-sm font-bold text-white"
                  >
                    Sign in to buy
                  </button>
                ) : (
                  <ManualVenmoButton
                    key={selected.id}
                    request={{ purpose: "coins", packId: selected.id }}
                  />
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setError(null);
                  }}
                  className="h-10 w-full rounded-xl border border-white/25 bg-black text-xs font-bold text-white"
                >
                  Back to packs
                </button>
              </section>
            )}

            {error && (
              <p className="rounded-lg border border-red-500/40 bg-black px-3 py-2 text-center text-xs text-red-400">
                {error}
              </p>
            )}
          </>
        }

        <section className="rounded-2xl border border-white/20 bg-black p-4 text-sm text-white/75">
          <p className="mb-2 flex items-center gap-2 font-bold text-white">
            <Lock className="h-4 w-4" /> How buying works
          </p>
          <ul className="space-y-1.5">
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Choose a coin pack and
              pay with Venmo.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Payments are processed
              securely by Stripe.
            </li>
            <li className="flex gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> Coins credit to your
              account across every device.
            </li>
          </ul>
        </section>

        <section className="rounded-2xl border border-dashed border-white/25 bg-black p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-white">
            <Sparkles className="h-4 w-4 text-[#fe2c55]" /> Sending gifts
          </p>
          <p className="mt-1 text-white/75">
            Open any LIVE stream and tap the pink 🎁 button. Coins are deducted when the gift sends,
            and the streamer earns diamonds at 100 coins = 50 diamonds = $0.50.
          </p>
        </section>
      </div>
    </div>
  );
}
