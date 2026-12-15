import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  Coins,
  FileCheck2,
  Gem,
  Gift,
  Loader2,
  Lock,
  Mail,
  Sparkles,
  UserCheck,
  Wallet as WalletIcon,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { WalletBalance } from "@/components/WalletBalance";
import { PAID_GOLD } from "@/components/PaidVideoFields";
import { formatPriceCents, usePaidVideoEarnings } from "@/lib/paidVideos";
import { useAuth } from "@/hooks/useAuth";
import { notifyCoinsChanged, useCoins } from "@/lib/coins";
import {
  CREATOR_FUND_MILESTONES,
  formatViews,
  myCreatorFund,
  type CreatorFund,
} from "@/lib/creatorFund";
import {
  COINS_PER_DIAMOND_EXCHANGE,
  DAILY_PAYOUT_LIMIT,
  MIN_PAYOUT,
  PAYOUT_METHODS,
  amountToPayout,
  canRequestPayout,
  exchangeDiamondsForCoins,
  formatDiamonds,
  formatUsd,
  myDiamondExchanges,
  myEarningsSummary,
  myGiftEarnings,
  myPayouts,
  notifyWalletChanged,
  payoutMethodLabel,
  requestPayout,
  setMyPayoutMethod,
  setMyTaxInfo,
  setMyVenmoHandle,
  useWallet,
  validateWithdrawalAmount,
  type DiamondExchangeRow,
  type EarningsSummary,
  type GiftEarning,
  type PayoutMethod,
  type PayoutRow,
} from "@/lib/payouts";
import { createStripeConnectOnboarding, stripeConnectStatus } from "@/lib/payouts.functions";

export const Route = createFileRoute("/wallet")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Balance & Cash Out — Coolerup" },
      {
        name: "description",
        content:
          "View your Coins, LIVE Diamonds, Creator Rewards, exchange diamonds for coins, and cash out.",
      },
      { property: "og:title", content: "Balance & Cash Out — Coolerup" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      {
        property: "og:description",
        content:
          "View your Coins, LIVE Diamonds, Creator Rewards, exchange diamonds for coins, and cash out.",
      },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: WalletPage,
});

const EMPTY_SUMMARY: EarningsSummary = {
  giftDiamonds: 0,
  giftUsd: 0,
  creatorFundUsd: 0,
  followerRewardUsd: 0,
  diamonds: 0,
  realBalance: 0,
  totalEarned: 0,
  cashable: 0,
};

function WalletPage() {
  const auth = useAuth();
  const coins = useCoins(auth.user?.id);
  const wallet = useWallet(auth.user?.id);
  const paid = usePaidVideoEarnings(auth.user?.id);

  const [summary, setSummary] = useState<EarningsSummary>(EMPTY_SUMMARY);
  const [gifts, setGifts] = useState<GiftEarning[]>([]);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [exchanges, setExchanges] = useState<DiamondExchangeRow[]>([]);
  const [fund, setFund] = useState<CreatorFund | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedMethod, setSelectedMethod] = useState<PayoutMethod>("venmo");
  const [amountInput, setAmountInput] = useState("");
  const [cashingOut, setCashingOut] = useState(false);

  const [editingMethod, setEditingMethod] = useState<"venmo" | "paypal" | null>(null);
  const [methodDraft, setMethodDraft] = useState("");
  const [savingMethod, setSavingMethod] = useState(false);

  const [connectBusy, setConnectBusy] = useState(false);
  const [connectStatus, setConnectStatus] = useState<{
    stripeConfigured: boolean;
    connected: boolean;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
  } | null>(null);

  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [exchangeDiamondsInput, setExchangeDiamondsInput] = useState("50");
  const [exchanging, setExchanging] = useState(false);

  const [taxOpen, setTaxOpen] = useState(false);
  const [legalNameInput, setLegalNameInput] = useState("");
  const [savingTax, setSavingTax] = useState(false);

  const load = useCallback(async () => {
    if (!auth.user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [nextSummary, nextGifts, nextPayouts, nextExchanges, nextFund, nextConnect] =
      await Promise.all([
        myEarningsSummary(),
        myGiftEarnings(50),
        myPayouts(50),
        myDiamondExchanges(30),
        myCreatorFund(auth.handle),
        stripeConnectStatus().catch(() => null),
      ]);
    setSummary(nextSummary);
    setGifts(nextGifts);
    setPayouts(nextPayouts);
    setExchanges(nextExchanges);
    setFund(nextFund);
    if (nextConnect) setConnectStatus(nextConnect);
    setLoading(false);
  }, [auth.user, auth.handle]);

  useEffect(() => {
    void load();
  }, [load]);

  // Sync preferred payout method from saved wallet state when loaded.
  useEffect(() => {
    if (wallet.defaultPayoutMethod) {
      setSelectedMethod(wallet.defaultPayoutMethod);
    } else if (wallet.stripePayoutsEnabled) {
      setSelectedMethod("stripe");
    } else if (wallet.paypalEmail) {
      setSelectedMethod("paypal");
    } else {
      setSelectedMethod("venmo");
    }
  }, [wallet.defaultPayoutMethod, wallet.stripePayoutsEnabled, wallet.paypalEmail]);

  // Pre-fill withdrawal amount with the full cashable balance once loaded if empty.
  useEffect(() => {
    if (wallet.cashable >= MIN_PAYOUT && !amountInput) {
      setAmountInput(wallet.cashable.toFixed(2));
    }
  }, [wallet.cashable, amountInput]);

  // Handle Stripe Connect return redirect (?connect=done).
  useEffect(() => {
    if (typeof window === "undefined" || !auth.user) return;
    const params = new URLSearchParams(window.location.search);
    const connectParam = params.get("connect");
    if (connectParam === "done" || connectParam === "refresh") {
      void stripeConnectStatus()
        .then((res) => {
          setConnectStatus(res);
          if (res.payoutsEnabled) {
            toast.success("Bank / Debit account connected for payouts");
            setSelectedMethod("stripe");
            void wallet.refresh();
          } else if (connectParam === "done") {
            toast.message("Verification pending", {
              description: "Finish your bank details in Stripe to enable direct payouts.",
            });
          }
        })
        .catch(() => {});
      const cleanUrl = `${window.location.pathname}`;
      window.history.replaceState({}, "", cleanUrl);
    }
  }, [auth.user, wallet]);

  const cashable = wallet.cashable;
  const ready = canRequestPayout(cashable);
  const remaining = amountToPayout(cashable);
  const remainingDaily = Math.max(
    0,
    (wallet.dailyLimit || DAILY_PAYOUT_LIMIT) - wallet.todayWithdrawn,
  );

  const parsedAmount = Number.parseFloat(amountInput);
  const targetAmount = Number.isFinite(parsedAmount) ? parsedAmount : cashable;
  const amountValidation = validateWithdrawalAmount({
    amount: targetAmount,
    cashable,
    todayWithdrawn: wallet.todayWithdrawn,
    dailyLimit: wallet.dailyLimit,
  });

  const stripeReady = Boolean(connectStatus?.payoutsEnabled || wallet.stripePayoutsEnabled);

  const selectedDestination = useMemo(() => {
    if (selectedMethod === "stripe") return stripeReady ? "Stripe Express account" : null;
    if (selectedMethod === "paypal") return wallet.paypalEmail;
    return wallet.venmoHandle ? `@${wallet.venmoHandle}` : null;
  }, [selectedMethod, stripeReady, wallet.paypalEmail, wallet.venmoHandle]);

  const startStripeOnboarding = async () => {
    if (!auth.user || connectBusy) return;
    setConnectBusy(true);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "https://coolerup.com";
      const result = await createStripeConnectOnboarding({ data: { origin } });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      if (typeof window !== "undefined") {
        window.location.assign(result.url);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open Stripe onboarding");
    } finally {
      setConnectBusy(false);
    }
  };

  const cashOut = async () => {
    if (!ready || cashingOut) return;
    if (!amountValidation.ok) {
      toast.error(amountValidation.error);
      return;
    }
    if (selectedMethod === "venmo" && !wallet.venmoHandle) {
      setEditingMethod("venmo");
      setMethodDraft("");
      toast.error("Add your Venmo username first");
      return;
    }
    if (selectedMethod === "paypal" && !wallet.paypalEmail) {
      setEditingMethod("paypal");
      setMethodDraft("");
      toast.error("Add your PayPal email first");
      return;
    }
    if (selectedMethod === "stripe" && !stripeReady) {
      toast.error("Connect your bank or debit card via Stripe first");
      return;
    }

    setCashingOut(true);
    const result = await requestPayout({
      amount: amountValidation.amount,
      method: selectedMethod,
    });
    setCashingOut(false);

    if (!result.ok) {
      toast.error(result.error ?? "Couldn't request a payout");
      if (result.error === "Add your Venmo username first") {
        setEditingMethod("venmo");
      } else if (result.error === "Add your PayPal email first") {
        setEditingMethod("paypal");
      }
      return;
    }

    const label = payoutMethodLabel(result.method ?? selectedMethod);
    toast.success(`${formatUsd(result.amount ?? amountValidation.amount)} cashout requested`, {
      description: `Sending to ${label}${result.destination ? ` (${result.destination})` : ""}`,
    });
    setAmountInput("");
    notifyWalletChanged();
    await Promise.all([wallet.refresh(), load()]);
  };

  const saveMethodDestination = async () => {
    if (!editingMethod) return;
    setSavingMethod(true);
    const res =
      editingMethod === "venmo"
        ? await setMyVenmoHandle(methodDraft)
        : await setMyPayoutMethod({
            method: "paypal",
            destination: methodDraft,
            makeDefault: true,
          });
    setSavingMethod(false);

    if (!res.ok) {
      toast.error(res.error ?? "Couldn't save payout destination");
      return;
    }

    if (editingMethod === "venmo") {
      await setMyPayoutMethod({
        method: "venmo",
        destination: methodDraft,
        makeDefault: true,
      }).catch(() => {});
      toast.success(
        (res as { venmoHandle?: string | null }).venmoHandle
          ? `Venmo saved (@${(res as { venmoHandle?: string | null }).venmoHandle})`
          : "Venmo removed",
      );
      setSelectedMethod("venmo");
    } else {
      toast.success(
        (res as { destination?: string | null }).destination
          ? `PayPal saved (${(res as { destination?: string | null }).destination})`
          : "PayPal removed",
      );
      setSelectedMethod("paypal");
    }
    setEditingMethod(null);
    await wallet.refresh();
  };

  const handleExchangeDiamonds = async () => {
    const count = Math.floor(Number(exchangeDiamondsInput));
    if (!Number.isFinite(count) || count < 1 || count > wallet.diamonds) {
      toast.error(
        wallet.diamonds < 1
          ? "You need at least 1 diamond to exchange"
          : `Enter between 1 and ${formatDiamonds(wallet.diamonds)} diamonds`,
      );
      return;
    }
    setExchanging(true);
    const res = await exchangeDiamondsForCoins(count);
    setExchanging(false);
    if (!res.ok) {
      toast.error(res.error ?? "Couldn't exchange diamonds");
      return;
    }
    toast.success(
      `Exchanged ${formatDiamonds(res.diamonds)} diamonds for ${formatDiamonds(res.coins)} coins`,
    );
    setExchangeOpen(false);
    notifyWalletChanged();
    notifyCoinsChanged();
    await Promise.all([wallet.refresh(), coins.refresh(), load()]);
  };

  const handleSaveTaxInfo = async () => {
    setSavingTax(true);
    const res = await setMyTaxInfo(legalNameInput, true);
    setSavingTax(false);
    if (!res.ok) {
      toast.error(res.error ?? "Enter your legal name to confirm");
      return;
    }
    toast.success("Taxpayer details saved");
    setTaxOpen(false);
    await wallet.refresh();
  };

  const pending = useMemo(() => payouts.filter((p) => p.status === "pending"), [payouts]);
  const exchangeCoinsPreview = Math.max(
    0,
    Math.floor(Number(exchangeDiamondsInput) || 0) * COINS_PER_DIAMOND_EXCHANGE,
  );

  return (
    <div className="mx-auto min-h-dvh w-full max-w-5xl bg-black px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[calc(env(safe-area-inset-top)+1rem)] text-white">
      <header className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            to="/"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-white/10"
            aria-label="Back to the feed"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold tracking-tight">Balance</h1>
            <p className="truncate text-xs text-white/55">
              LIVE Rewards · Creator Rewards · Coins · Cash Out
            </p>
          </div>
        </div>
        <Link
          to="/creator"
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-white/15 px-3.5 py-2 text-xs font-semibold text-white/90 hover:bg-white/10 whitespace-nowrap"
        >
          Creator Rewards <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </header>

      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left column: Balance & Coins summary + Withdraw form */}
        <div className="space-y-4 lg:col-span-7">
          <WalletBalance showCashout={false} />

          {/* Coins + Diamond Exchange bar (TikTok Balance style) */}
          <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium text-white/55">
                  <Coins className="h-4 w-4 text-amber-400" aria-hidden="true" /> Coins
                </p>
                <p className="mt-0.5 text-2xl font-bold tabular-nums">
                  {coins.balance == null ? "—" : formatDiamonds(coins.balance)}
                </p>
                <p className="text-xs text-white/45">
                  Send LIVE gifts or convert Diamonds (1 💎 = 2 coins)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setExchangeDiamondsInput(String(Math.min(50, Math.max(1, wallet.diamonds))));
                    setExchangeOpen(true);
                  }}
                  disabled={wallet.diamonds < 1}
                  className="min-h-[44px] gap-1.5 border-white/15 bg-white/5 text-white hover:bg-white/10"
                >
                  <ArrowLeftRight className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                  Exchange Diamonds
                </Button>
                <Link
                  to="/coins/recharge"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black hover:bg-white/90 whitespace-nowrap"
                >
                  Recharge
                </Link>
              </div>
            </div>
          </section>

          {/* TikTok-style Cash Out / Withdraw flow */}
          <section
            id="withdraw-panel"
            className="rounded-2xl border border-white/10 bg-zinc-950 p-5"
            aria-label="Withdraw funds"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">Withdraw</h2>
                <p className="mt-0.5 text-xs text-white/55 tabular-nums">
                  {formatUsd(MIN_PAYOUT)} minimum · {formatUsd(remainingDaily)} left of{" "}
                  {formatUsd(wallet.dailyLimit)} daily limit · $0.00 fee
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTaxOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-white/80 hover:bg-white/10"
              >
                <FileCheck2
                  className={`h-3.5 w-3.5 ${wallet.taxInfoSubmitted ? "text-emerald-400" : "text-amber-300"}`}
                  aria-hidden="true"
                />
                {wallet.taxInfoSubmitted ? "Tax info on file" : "Add tax info"}
              </button>
            </div>

            {/* Method picker */}
            <div className="mt-4">
              <p className="text-xs font-medium text-white/60">Payout method</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {PAYOUT_METHODS.map((m) => {
                  const active = selectedMethod === m.id;
                  const configured =
                    m.id === "stripe"
                      ? stripeReady
                      : m.id === "paypal"
                        ? Boolean(wallet.paypalEmail)
                        : Boolean(wallet.venmoHandle);
                  const subText =
                    m.id === "stripe"
                      ? stripeReady
                        ? "Connected"
                        : "Set up Stripe"
                      : m.id === "paypal"
                        ? wallet.paypalEmail || "Add email"
                        : wallet.venmoHandle
                          ? `@${wallet.venmoHandle}`
                          : "Add handle";

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMethod(m.id)}
                      className={`flex min-h-[60px] flex-col items-start justify-between rounded-xl border p-3 text-left transition-colors ${
                        active
                          ? "border-[#fe2c55] bg-[#fe2c55]/10 text-white"
                          : "border-white/10 bg-white/[0.02] text-white/75 hover:bg-white/[0.05]"
                      }`}
                    >
                      <span className="flex w-full items-center justify-between gap-1 text-xs font-semibold">
                        <span className="flex items-center gap-1.5 truncate">
                          {m.id === "stripe" ? (
                            <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : m.id === "paypal" ? (
                            <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <Banknote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">{m.label}</span>
                        </span>
                        {configured ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : null}
                      </span>
                      <span className="mt-1 w-full truncate text-[11px] text-white/50">
                        {subText} · {m.eta}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Selected method configuration box */}
              <div className="mt-3 rounded-xl border border-white/10 bg-black/50 p-3">
                {selectedMethod === "stripe" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white/80">
                        {stripeReady
                          ? "Direct bank or debit card payout via Stripe Express"
                          : connectStatus?.connected
                            ? "Finish Stripe verification to unlock bank payouts"
                            : "Connect a bank account or debit card via Stripe"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-white/45">
                        {stripeReady
                          ? "Automatic direct transfer · 1–3 business days"
                          : connectStatus && !connectStatus.stripeConfigured
                            ? "Stripe Connect isn't enabled on this preview build yet — you can use PayPal or Venmo right away."
                            : "Identity & payout details are verified directly by Stripe"}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant={stripeReady ? "outline" : "default"}
                      disabled={connectBusy}
                      onClick={() => void startStripeOnboarding()}
                      className="min-h-[40px] shrink-0"
                    >
                      {connectBusy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                      {stripeReady
                        ? "Update bank"
                        : connectStatus?.connected
                          ? "Resume Stripe setup"
                          : "Connect bank / card"}
                    </Button>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-white/50">
                          {selectedMethod === "paypal" ? "PayPal email" : "Venmo username"}
                        </p>
                        <p className="truncate text-sm font-medium">
                          {selectedDestination ??
                            (selectedMethod === "paypal"
                              ? "No PayPal email saved yet"
                              : "No Venmo username yet")}
                        </p>
                      </div>
                      {editingMethod !== selectedMethod ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMethod(selectedMethod);
                            setMethodDraft(
                              selectedMethod === "paypal"
                                ? (wallet.paypalEmail ?? "")
                                : (wallet.venmoHandle ?? ""),
                            );
                          }}
                          className="min-h-[40px] shrink-0 rounded-xl border border-white/15 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/10"
                        >
                          {selectedDestination ? "Change" : "Add"}
                        </button>
                      ) : null}
                    </div>
                    {editingMethod === selectedMethod ? (
                      <div className="mt-2.5 flex items-center gap-2">
                        <Input
                          value={methodDraft}
                          onChange={(e) => setMethodDraft(e.target.value)}
                          placeholder={
                            selectedMethod === "paypal" ? "you@example.com" : "@your-venmo"
                          }
                          type={selectedMethod === "paypal" ? "email" : "text"}
                          autoFocus
                          className="border-white/15 bg-zinc-900 text-white"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void saveMethodDestination();
                          }}
                        />
                        <Button
                          onClick={() => void saveMethodDestination()}
                          disabled={savingMethod}
                          className="min-h-[40px] shrink-0"
                        >
                          {savingMethod ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : null}
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setEditingMethod(null)}
                          className="min-h-[40px] shrink-0 text-white/70"
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>

            {/* Amount selection */}
            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="withdraw-amount" className="text-xs font-medium text-white/60">
                  Withdrawal amount (USD)
                </label>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => setAmountInput(Math.min(cashable, remainingDaily).toFixed(2))}
                  className="text-xs font-semibold text-[#25f4ee] hover:underline disabled:opacity-40"
                >
                  Withdraw all ({formatUsd(Math.min(cashable, remainingDaily))})
                </button>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <div className="relative min-w-[140px] flex-1">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base font-semibold text-white/50">
                    $
                  </span>
                  <Input
                    id="withdraw-amount"
                    type="number"
                    inputMode="decimal"
                    min={MIN_PAYOUT}
                    max={Math.max(MIN_PAYOUT, Math.min(cashable, remainingDaily))}
                    step="0.01"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="1.00"
                    className="h-12 border-white/15 bg-black/50 pl-7 text-lg font-semibold tabular-nums text-white"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 10, 25, 50].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={cashable < preset}
                      onClick={() => setAmountInput(preset.toFixed(2))}
                      className="min-h-[48px] rounded-xl border border-white/15 px-3 text-xs font-semibold tabular-nums text-white/85 hover:bg-white/10 disabled:opacity-35"
                    >
                      ${preset}
                    </button>
                  ))}
                </div>
              </div>

              {!ready ? (
                <p className="mt-2 text-xs text-white/55">
                  Earn {formatUsd(remaining)} more in LIVE gifts, paid videos, or Creator Rewards to
                  reach the {formatUsd(MIN_PAYOUT)} minimum.
                </p>
              ) : !amountValidation.ok ? (
                <p className="mt-2 text-xs text-amber-300">{amountValidation.error}</p>
              ) : (
                <p className="mt-2 text-xs text-white/45 tabular-nums">
                  You&apos;ll receive {formatUsd(amountValidation.amount)} via{" "}
                  {payoutMethodLabel(selectedMethod)}
                  {selectedDestination ? ` · ${selectedDestination}` : ""}.
                </p>
              )}
            </div>

            <Button
              type="button"
              onClick={() => void cashOut()}
              disabled={!ready || cashingOut || !amountValidation.ok}
              className="mt-4 h-12 w-full rounded-xl bg-[#fe2c55] text-base font-semibold text-white hover:bg-[#e0264c] disabled:bg-white/10 disabled:text-white/40"
            >
              {cashingOut ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Banknote className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {ready && amountValidation.ok
                ? `Withdraw ${formatUsd(amountValidation.amount)}`
                : `${formatUsd(remaining)} to ${formatUsd(MIN_PAYOUT)} minimum`}
            </Button>
          </section>
        </div>

        {/* Right column: Earnings breakdown, Gifts, Creator Fund, Transactions */}
        <div className="lg:col-span-5">
          <Tabs defaultValue="overview">
            <TabsList className="grid w-full grid-cols-4 bg-white/5">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="gifts">LIVE</TabsTrigger>
              <TabsTrigger value="fund">Rewards</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Stat
                  icon={<Gift className="h-4 w-4 text-pink-400" />}
                  label="LIVE Gifts"
                  value={formatUsd(summary.giftUsd)}
                  hint={`${formatDiamonds(summary.giftDiamonds)} diamonds`}
                />
                <Stat
                  icon={<Sparkles className="h-4 w-4 text-cyan-300" />}
                  label="Creator Rewards"
                  value={formatUsd(summary.creatorFundUsd)}
                  hint="View milestones"
                />
                <Stat
                  icon={<UserCheck className="h-4 w-4 text-emerald-300" />}
                  label="Follower bonus"
                  value={formatUsd(summary.followerRewardUsd)}
                  hint="First-follower reward"
                />
                <Stat
                  icon={<Lock className="h-4 w-4 text-amber-300" />}
                  label="Paid videos"
                  value={formatPriceCents(paid.creatorCents)}
                  hint={
                    paid.sales === 0
                      ? "No unlocks yet"
                      : `${paid.sales} unlock${paid.sales === 1 ? "" : "s"} · 80% share`
                  }
                />
              </div>

              <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Lock className="h-4 w-4" style={{ color: PAID_GOLD }} aria-hidden="true" /> Paid
                  video revenue split
                </h2>
                <p className="mt-1 text-xs text-white/50">
                  Creators keep 80% of every paid video unlock.
                </p>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-white/[0.04] px-2 py-2.5">
                    <dt className="text-xs text-white/50">Gross</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                      {formatPriceCents(paid.grossCents)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] px-2 py-2.5">
                    <dt className="text-xs text-white/50">Your 80%</dt>
                    <dd
                      className="mt-0.5 text-sm font-semibold tabular-nums"
                      style={{ color: PAID_GOLD }}
                    >
                      {formatPriceCents(paid.creatorCents)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] px-2 py-2.5">
                    <dt className="text-xs text-white/50">Platform 20%</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums">
                      {formatPriceCents(paid.platformCents)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4 text-xs text-white/60">
                <h3 className="text-sm font-semibold text-white">How Coolerup payouts work</h3>
                <ul className="mt-2 space-y-1.5">
                  <li>100 Coins = 50 LIVE Diamonds = $0.50 ($0.01 per Diamond).</li>
                  <li>Exchange Diamonds for Coins anytime at 1 💎 = 2 Coins.</li>
                  <li>Cash out starting at $10.00 up to $1,000.00 per day with $0.00 fee.</li>
                  <li>If a payout is rejected, your Diamonds and cash return automatically.</li>
                </ul>
              </section>
            </TabsContent>

            <TabsContent value="gifts" className="mt-4">
              <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <Gift className="h-4 w-4 text-pink-400" aria-hidden="true" /> LIVE Gifts
                    received
                  </h2>
                  <Link
                    to="/live/dashboard"
                    className="text-xs font-semibold text-[#25f4ee] hover:underline"
                  >
                    LIVE dashboard
                  </Link>
                </div>
                {loading ? (
                  <p className="mt-4 flex items-center gap-2 text-sm text-white/50">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
                  </p>
                ) : gifts.length === 0 ? (
                  <p className="mt-4 text-sm text-white/55">
                    No LIVE gifts yet. Go LIVE — every gift converts into Diamonds worth{" "}
                    {formatUsd(0.01)} each.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-white/10">
                    {gifts.map((g) => (
                      <li key={g.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {g.giftType}
                            {g.quantity > 1 ? ` ×${g.quantity}` : ""} from @
                            {g.senderUsername ?? "someone"}
                          </p>
                          <p className="text-xs text-white/45">
                            {g.coins} coins · {new Date(g.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums text-emerald-300">
                            +{formatUsd(g.amount)}
                          </p>
                          <p className="text-xs tabular-nums text-white/45">
                            {formatDiamonds(g.diamonds)} 💎
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </TabsContent>

            <TabsContent value="fund" className="mt-4">
              <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold">Creator Rewards Program</h2>
                    <p className="mt-1 text-xs text-white/55">
                      {fund?.qualified
                        ? "Qualified — video view milestones pay automatically."
                        : "Reach 10 followers and 10K views in 30 days to qualify."}
                    </p>
                  </div>
                  <p className="text-right text-lg font-semibold tabular-nums text-emerald-300">
                    {formatUsd(fund?.earned ?? 0)}
                  </p>
                </div>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-white/[0.04] py-2">
                    <dt className="text-xs text-white/45">Views</dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      {formatViews(fund?.totalViews ?? 0)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] py-2">
                    <dt className="text-xs text-white/45">30-day</dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      {formatViews(fund?.views30d ?? 0)}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-white/[0.04] py-2">
                    <dt className="text-xs text-white/45">Followers</dt>
                    <dd className="text-sm font-semibold tabular-nums">
                      {formatDiamonds(fund?.followers ?? 0)}
                    </dd>
                  </div>
                </dl>
                <ul className="mt-3 space-y-1.5">
                  {CREATOR_FUND_MILESTONES.map((m) => {
                    const paidMilestone = (fund?.earnings ?? []).some(
                      (e) => e.milestoneViews === m.views,
                    );
                    const reached = (fund?.totalViews ?? 0) >= m.views;
                    return (
                      <li
                        key={m.views}
                        className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2 text-sm"
                      >
                        <span className="flex items-center gap-2 text-white/75">
                          {paidMilestone ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Gem className="h-4 w-4 text-white/30" aria-hidden="true" />
                          )}
                          {formatViews(m.views)} views
                        </span>
                        <span
                          className={`tabular-nums ${
                            paidMilestone
                              ? "font-semibold text-emerald-300"
                              : reached
                                ? "text-white"
                                : "text-white/40"
                          }`}
                        >
                          {formatUsd(m.amount)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <Link
                  to="/creator"
                  className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-[#25f4ee]"
                >
                  Open full creator dashboard{" "}
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </section>
            </TabsContent>

            <TabsContent value="history" className="mt-4 space-y-4">
              <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Clock className="h-4 w-4 text-white/60" aria-hidden="true" /> Cashout history
                </h2>
                {loading ? (
                  <p className="mt-3 flex items-center gap-2 text-sm text-white/50">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
                  </p>
                ) : payouts.length === 0 ? (
                  <p className="mt-3 text-sm text-white/50">
                    No withdrawals yet. You need {formatUsd(MIN_PAYOUT)} of cashable balance to
                    request one.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-white/10">
                    {payouts.map((p) => (
                      <li key={p.id} className="py-2.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold tabular-nums">
                              {formatUsd(p.amount)}
                            </p>
                            <p className="truncate text-xs text-white/50">
                              {payoutMethodLabel(p.method)}
                              {p.destination ? ` · ${p.destination}` : ""} ·{" "}
                              {new Date(p.requestedAt).toLocaleDateString()}
                            </p>
                          </div>
                          <PayoutStatusText status={p.status} />
                        </div>
                        {p.note ? <p className="mt-1 text-xs text-white/45">{p.note}</p> : null}
                      </li>
                    ))}
                  </ul>
                )}
                {pending.length > 0 ? (
                  <p className="mt-3 text-xs text-amber-300/85">
                    {pending.length} cashout{pending.length === 1 ? "" : "s"} currently processing.
                  </p>
                ) : null}
              </section>

              {exchanges.length > 0 ? (
                <section className="rounded-2xl border border-white/10 bg-zinc-950 p-4">
                  <h2 className="flex items-center gap-2 text-sm font-semibold">
                    <ArrowLeftRight className="h-4 w-4 text-cyan-300" aria-hidden="true" /> Diamond
                    to Coin exchanges
                  </h2>
                  <ul className="mt-3 divide-y divide-white/10">
                    {exchanges.map((ex) => (
                      <li
                        key={ex.id}
                        className="flex items-center justify-between gap-3 py-2 text-sm"
                      >
                        <span className="text-white/80 tabular-nums">
                          {formatDiamonds(ex.diamonds)} 💎 → +{formatDiamonds(ex.coins)} coins
                        </span>
                        <span className="text-xs text-white/45">
                          {new Date(ex.createdAt).toLocaleDateString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </TabsContent>
          </Tabs>
        </div>
      </div>

      {/* Exchange Diamonds -> Coins dialog */}
      <Dialog open={exchangeOpen} onOpenChange={setExchangeOpen}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white">
          <DialogHeader>
            <DialogTitle>Exchange Diamonds for Coins</DialogTitle>
            <DialogDescription className="text-white/60">
              Convert earned LIVE Diamonds into Coins to send gifts. Rate: 1 💎 = 2 Coins.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="flex items-center justify-between text-xs text-white/60">
              <span>Available Diamonds</span>
              <span className="font-semibold tabular-nums text-white">
                {formatDiamonds(wallet.diamonds)} 💎
              </span>
            </div>
            <Input
              type="number"
              min={1}
              max={Math.max(1, wallet.diamonds)}
              value={exchangeDiamondsInput}
              onChange={(e) => setExchangeDiamondsInput(e.target.value)}
              className="border-white/15 bg-black text-white tabular-nums"
            />
            <div className="flex flex-wrap gap-2">
              {[25, 50, 100, 500]
                .filter((preset) => preset <= wallet.diamonds)
                .map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setExchangeDiamondsInput(String(preset))}
                    className="rounded-lg border border-white/15 px-2.5 py-1 text-xs font-medium text-white/80 hover:bg-white/10"
                  >
                    {preset} 💎 ({preset * 2} coins)
                  </button>
                ))}
              {wallet.diamonds > 0 ? (
                <button
                  type="button"
                  onClick={() => setExchangeDiamondsInput(String(wallet.diamonds))}
                  className="rounded-lg border border-white/15 px-2.5 py-1 text-xs font-medium text-cyan-300 hover:bg-white/10"
                >
                  Max ({formatDiamonds(wallet.diamonds)})
                </button>
              ) : null}
            </div>
            <div className="rounded-xl bg-white/[0.04] p-3 text-sm">
              <span className="text-white/60">You receive: </span>
              <span className="font-bold tabular-nums text-amber-300">
                {formatDiamonds(exchangeCoinsPreview)} coins
              </span>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setExchangeOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleExchangeDiamonds()}
              disabled={exchanging || wallet.diamonds < 1 || exchangeCoinsPreview < 2}
              className="bg-[#fe2c55] text-white hover:bg-[#e0264c]"
            >
              {exchanging ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Exchange now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Taxpayer info dialog */}
      <Dialog open={taxOpen} onOpenChange={setTaxOpen}>
        <DialogContent className="border-white/15 bg-zinc-950 text-white">
          <DialogHeader>
            <DialogTitle>Creator Tax Information (W-9)</DialogTitle>
            <DialogDescription className="text-white/60">
              Confirm your legal name for creator payout compliance and tax records.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <label htmlFor="tax-legal-name" className="text-xs font-medium text-white/70">
              Full legal name
            </label>
            <Input
              id="tax-legal-name"
              value={legalNameInput}
              onChange={(e) => setLegalNameInput(e.target.value)}
              placeholder="First and last name"
              className="border-white/15 bg-black text-white"
            />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setTaxOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleSaveTaxInfo()} disabled={savingTax}>
              {savingTax ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Save tax info
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-zinc-950 p-3.5">
      <p className="flex items-center gap-1.5 text-xs text-white/55">
        {icon}
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-white/45">{hint}</p>
    </div>
  );
}

function PayoutStatusText({ status }: { status: PayoutRow["status"] }) {
  if (status === "paid") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Paid
      </span>
    );
  }
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-400">
        <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Refunded
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-300">
      <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Pending
    </span>
  );
}
