import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Ban,
  Check,
  Clock,
  Coins,
  Crown,
  EyeOff,
  Flag,
  Gift,
  Loader2,
  Power,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { FreeCoinClaimsPanel } from "@/components/FreeCoinClaimsPanel";
import { TikTokSyncPanel } from "@/components/TikTokSyncPanel";
import { AgeVerificationAdminPanel } from "@/components/AgeVerificationAdminPanel";
import { AccountVerificationAdmin } from "@/components/AccountVerificationAdmin";
import { KidsSafeAdminPanel } from "@/components/KidsSafeAdminPanel";
import { PendingPurchasesAdminPanel } from "@/components/PendingPurchasesAdminPanel";
import { useAuth } from "@/hooks/useAuth";
import { isOwnerHandle } from "@/lib/pendingPurchases";
import { adminListPendingPurchases } from "@/lib/pendingPurchases.functions";
import {
  adminCoinVenmoOrders,
  adminReviewCoinVenmoOrder,
  type AdminVenmoOrder,
} from "@/lib/coins.functions";
import { usdFromCents } from "@/lib/coins";
import { venmoStatusLabel } from "@/lib/venmo";
import { PayoutsPanel } from "@/components/PayoutsPanel";
import { AlertTriangle, ExternalLink, Mail } from "lucide-react";
import {
  adminBan,
  adminBanReportedUser,
  adminBans,
  adminDismissReport,
  adminHiddenContent,
  adminRestoreHidden,
  adminReviewDecide,
  adminReviewQueue,
  adminWarnings,
  adminModerationLog,
  adminReports,
  adminUnban,
  amIAdmin,
  reasonDisplayLabel,
  type AdminBan,
  type AdminHiddenItem,
  type AdminReport,
  type ModerationLogRow,
  type ReviewQueueItem,
  type WarningRow,
} from "@/lib/moderation";
import { appBuildId } from "@/lib/appBuild";
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  fetchAppStatus,
  setAppStatus,
  type AppStatus,
} from "@/lib/maintenance";

export const Route = createFileRoute("/admin")({
  staticData: { sitemap: false },
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const raw = search["tab"];
    if (
      raw === "purchases" ||
      raw === "reports" ||
      raw === "hidden" ||
      raw === "bans" ||
      raw === "log" ||
      raw === "coins" ||
      raw === "free" ||
      raw === "payouts" ||
      raw === "tiktok" ||
      raw === "ageverify" ||
      raw === "verification" ||
      raw === "kids" ||
      raw === "update"
    ) {
      return { tab: raw };
    }
    return {};
  },
  head: () => ({
    meta: [
      { title: "Moderation — Coolerup" },
      { name: "description", content: "Review reports and manage bans." },
      { property: "og:title", content: "Moderation — Coolerup" },
      {
        property: "og:description",
        content: "Review reports, verification requests, and manage bans on Coolerup.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: AdminPage,
});

type Tab =
  | "purchases"
  | "reports"
  | "hidden"
  | "review"
  | "warnings"
  | "bans"
  | "log"
  | "coins"
  | "free"
  | "payouts"
  | "tiktok"
  | "ageverify"
  | "verification"
  | "kids"
  | "update";

const reasonLabel = (id: string) => reasonDisplayLabel(id);

const targetTypeLabel = (kind: string | null | undefined) => {
  if (kind === "full_video") return "Full Video";
  if (kind === "comment") return "Comment";
  if (kind === "profile") return "Profile";
  return "Video";
};

function previewOf(payload: Record<string, unknown> | null): string {
  if (!payload) return "";
  for (const key of [
    "caption",
    "title",
    "description",
    "body",
    "message",
    "text",
    "content",
    "bio",
    "display_name",
    "username",
  ]) {
    const value = payload[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

type WarningTally = { username: string; total: number; live: number; rows: WarningRow[] };

function warningTally(rows: WarningRow[]): WarningTally[] {
  const map = new Map<string, WarningTally>();
  for (const row of rows) {
    const key = row.username || row.user_id || "unknown";
    const entry = map.get(key) ?? { username: row.username || "", total: 0, live: 0, rows: [] };
    entry.total += 1;
    if (!row.consumed) entry.live += 1;
    entry.rows.push(row);
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => b.live - a.live || b.total - a.total);
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const banLength = (b: AdminBan) => {
  if (b.is_permanent) return "Permanent";
  if (!b.expires_at) return "Indefinite";
  const ms = new Date(b.expires_at).getTime() - Date.now();
  if (ms <= 0) return "Expired";
  const hours = Math.round(ms / 3_600_000);
  return hours >= 48 ? `${Math.round(hours / 24)}d left` : `${hours}h left`;
};

/**
 * Auto Ban · visual scan controls.
 *
 * Text is classified inside Postgres. Pictures and video frames need an
 * external model, and the queue that holds them used to have no consumer at
 * all — so explicit footage with a clean caption stayed up forever. These
 * buttons drain that queue on demand and show whether a provider is set up.
 */
function SafetyScanPanel({ onDone }: { onDone: () => void }) {
  const [pending, setPending] = useState<number | null>(null);
  const [queue, setQueue] = useState<Record<string, unknown> | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [busy, setBusy] = useState<"queue" | "sweep" | "status" | "resolve" | null>(null);
  const [last, setLast] = useState<string | null>(null);

  const call = useCallback(
    async (action: "queue" | "sweep" | "status" | "resolve") => {
      setBusy(action);
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error("Sign in again to run a scan");

        const res = await fetch("/api/moderation/scan", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action,
            limit: action === "sweep" || action === "resolve" ? 5000 : 25,
          }),
        });
        const body = (await res.json()) as Record<string, unknown>;
        if (!res.ok) throw new Error(String(body["error"] ?? "Scan failed"));

        setProvider((body["provider"] as string | null) ?? null);
        if (action === "status") {
          setPending(Number(body["pending"] ?? 0));
          setQueue((body["queue"] as Record<string, unknown> | undefined) ?? null);
        } else if (action === "resolve") {
          setLast(
            `Cleared queue: ${body["checked"] ?? 0} checked · hidden ${
              body["hidden"] ?? 0
            } · skipped ${body["skipped"] ?? 0} · errors ${body["errors"] ?? 0}`,
          );
          onDone();
          void call("status");
        } else if (action === "queue") {
          setLast(
            `Scanned ${body["scanned"] ?? 0} · hidden ${body["hidden"] ?? 0} · clean ${
              body["clean"] ?? 0
            } · errors ${body["errors"] ?? 0}`,
          );
          onDone();
        } else {
          const text = (body["text"] as Record<string, unknown> | undefined) ?? {};
          const media = (body["media"] as Record<string, unknown> | undefined) ?? {};
          setLast(
            `Existing content: hidden ${text["hidden"] ?? 0} by text · scanned ${
              media["scanned"] ?? 0
            } media · hidden ${media["hidden"] ?? 0}`,
          );
          onDone();
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Scan failed");
      } finally {
        setBusy(null);
      }
    },
    [onDone],
  );

  useEffect(() => {
    void call("status");
  }, [call]);

  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" /> Safety scan
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {pending === null
              ? "Checking queue…"
              : provider === null
                ? `${pending} item(s) cannot be pixel-scanned — they clear on the first report`
                : `${pending} media file(s) waiting to be scanned`}
            {queue && (
              <span className="ml-1 text-muted-foreground/70">
                (done {String(queue["done"] ?? 0)} · skipped {String(queue["skipped"] ?? 0)} · error{" "}
                {String(queue["error"] ?? 0)})
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            className="gap-1.5"
            disabled={busy !== null}
            onClick={() => void call("queue")}
          >
            {busy === "queue" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Scan new uploads
          </Button>
          <Button
            size="sm"
            className="gap-1.5"
            disabled={busy !== null}
            onClick={() => void call("sweep")}
          >
            {busy === "sweep" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            Scan all existing content
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={busy !== null}
            onClick={() => void call("resolve")}
          >
            {busy === "resolve" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            Clear queue without a key
          </Button>
        </div>
      </div>

      {provider === null && (
        <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Visual scanning is <strong>OFF</strong>. A single credible report now hides a video
          (account at least 24h old, not the owner, not a mass-reporter), so nothing stalls. Add{" "}
          <code>SIGHTENGINE_API_USER</code> and <code>SIGHTENGINE_API_SECRET</code> in Lovable →
          Settings → Environment (or Supabase secrets) to catch nudity in brand-new uploads that
          nobody has reported yet.
        </p>
      )}
      {last && <p className="mt-2 text-xs text-muted-foreground">{last}</p>}
    </div>
  );
}

function AdminPage() {
  const { tab: initialTab } = Route.useSearch();
  const auth = useAuth();
  const isOwner = isOwnerHandle(auth.handle);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>(initialTab ?? "reports");
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [bans, setBans] = useState<AdminBan[]>([]);
  const [hiddenItems, setHiddenItems] = useState<AdminHiddenItem[]>([]);
  const [reviewItems, setReviewItems] = useState<ReviewQueueItem[]>([]);
  const [warningRows, setWarningRows] = useState<WarningRow[]>([]);
  const [log, setLog] = useState<ModerationLogRow[]>([]);
  const [coinOrders, setCoinOrders] = useState<AdminVenmoOrder[]>([]);
  const [pendingPurchasesCount, setPendingPurchasesCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [statusBusy, setStatusBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [r, b, l, h, rq, wn] = await Promise.all([
        adminReports(200),
        adminBans(),
        adminModerationLog(200),
        adminHiddenContent(500).catch(() => [] as AdminHiddenItem[]),
        adminReviewQueue(200).catch(() => [] as ReviewQueueItem[]),
        adminWarnings(500).catch(() => [] as WarningRow[]),
      ]);
      setReports(r);
      setBans(b);
      setLog(l);
      setHiddenItems(h);
      setReviewItems(rq);
      setWarningRows(wn);
      try {
        setCoinOrders(await adminCoinVenmoOrders());
      } catch {
        // Coin orders are optional; a failure here shouldn't blank moderation.
        setCoinOrders([]);
      }
      if (isOwner) {
        try {
          const pp = await adminListPendingPurchases();
          if (pp.ok) {
            setPendingPurchasesCount(pp.rows.filter((row) => row.status === "pending").length);
          }
        } catch {
          setPendingPurchasesCount(0);
        }
      }
      const s = await fetchAppStatus();
      setStatus(s);
      if (s?.message) setStatusMsg(s.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load moderation data");
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    let active = true;
    void amIAdmin().then((ok) => {
      if (!active) return;
      setIsAdmin(ok);
      if (ok) void refresh();
    });
    return () => {
      active = false;
    };
  }, [refresh]);

  const run = async (
    key: string,
    fn: () => Promise<{ ok: boolean; error?: string | undefined }>,
    success: string,
  ) => {
    setBusy(key);
    try {
      const res = await fn();
      if (!res.ok) {
        toast.error(res.error || "Action failed");
        return;
      }
      toast.success(success);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  /**
   * Flip the update switch. This is the "shut the app down" button: everyone
   * else's tab stops rendering the app within ~15s and shows a holding page
   * until it's switched back off.
   */
  const toggleMaintenance = async (on: boolean) => {
    setStatusBusy(true);
    try {
      const res = await setAppStatus(on, statusMsg || null);
      if (!res.ok) {
        toast.error(res.error || "Couldn't change update mode");
        return;
      }
      toast.success(on ? "App is shut down for everyone" : "App is back up");
      setStatus(await fetchAppStatus());
    } finally {
      setStatusBusy(false);
    }
  };

  if (isAdmin === null) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        Checking permissions…
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-destructive/15">
          <ShieldOff className="h-8 w-8 text-destructive" />
        </div>
        <h1 className="text-xl font-bold">Admins only</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          This page is for moderators. If you think you should have access, ask an admin to grant
          you the <code className="rounded bg-muted px-1">admin</code> role.
        </p>
        <Button asChild variant="secondary">
          <Link to="/">Back to the feed</Link>
        </Button>
      </main>
    );
  }

  const pending = reports.filter((r) => r.status === "pending");
  const activeBans = bans.filter((b) => b.active && b.kind === "ban");
  const activeMutes = bans.filter((b) => b.active && b.kind === "mute");
  const pendingCoins = coinOrders.filter((o) => o.status === "submitted").length;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-4xl bg-background px-4 pb-24 pt-4">
      <header className="mb-5 flex items-center gap-3">
        <Button asChild variant="ghost" size="icon" aria-label="Back">
          <Link to="/">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Moderation
          </h1>
          <p className="text-xs text-muted-foreground">
            {pending.length} pending · {activeBans.length} banned · {activeMutes.length} muted
          </p>
        </div>
        <Button asChild variant="secondary" size="sm" className="gap-2">
          <Link to="/admin/codes">
            <Gift className="h-4 w-4" />
            Codes
          </Link>
        </Button>
        <Button asChild variant="secondary" size="sm" className="gap-2">
          <Link to="/admin/subscriptions">
            <Crown className="h-4 w-4" />
            Lifetime
          </Link>
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void refresh()}
          disabled={loading}
          className="gap-2"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </header>

      <div className="mb-4 flex flex-wrap gap-1 rounded-lg bg-black border border-white/15 p-1">
        {(
          [
            ...(isOwner
              ? ([["purchases", `Pending Purchases (${pendingPurchasesCount})`]] as const)
              : []),
            ["reports", `Reports (${pending.length})`],
            ["hidden", `Hidden / Taken Down (${hiddenItems.length})`],
            ["review", `Review Queue (${reviewItems.length})`],
            ["warnings", `Warnings (${warningRows.length})`],
            ["bans", `Bans (${activeBans.length + activeMutes.length})`],
            ["log", "Log"],
            ["coins", `Coins (${pendingCoins})`],
            ["free", "Free coins"],
            ["payouts", "Payouts"],
            ["tiktok", "TikTok"],
            ["ageverify", "ID Checks"],
            ["verification", "Verification"],
            ["kids", "Kids Safe"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex-1 whitespace-nowrap rounded-md px-2 py-2 text-xs font-semibold ${
              tab === id ? "border border-white/40 bg-black text-white" : "bg-black text-white/65"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "purchases" && isOwner && (
        <section className="space-y-3">
          <PendingPurchasesAdminPanel viewerHandle={auth.handle} />
        </section>
      )}

      {tab === "reports" && (
        <section className="space-y-3 rounded-2xl bg-black p-1 text-white">
          {reports.length === 0 && <Empty text="No reports yet. Nice." />}
          {reports.map((r) => {
            // Soft-delete targets: comments live in their own table, everything
            // else is a video. We never hard-delete from this page.
            const reportedCommentId =
              r.comment_id || r.details?.match(/\[comment:([0-9a-f-]{36})\]/i)?.[1] || null;
            const targetLink =
              r.target_url ||
              (r.target_type === "full_video" && r.video_id
                ? `/watch/${r.video_id}`
                : r.video_id
                  ? `/v/${r.video_id}`
                  : r.reported_username
                    ? `/u/${r.reported_username}`
                    : null);
            return (
              <article
                key={r.id}
                className="rounded-xl border border-white/15 bg-black p-4 text-white"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                      <Flag className="h-4 w-4 text-[#FE2C55]" />
                      {reasonLabel(r.reason)}
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-white/80">
                        {targetTypeLabel(r.target_type)}
                      </span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-white/75">
                        {r.status}
                      </span>
                      {r.action_taken && (
                        <span className="rounded-full bg-[#FE2C55]/20 px-2 py-0.5 text-[11px] font-medium text-[#FE2C55]">
                          {r.action_taken}
                        </span>
                      )}
                      {r.email_sent && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          <Mail className="h-3 w-3" /> Emailed
                        </span>
                      )}
                    </p>

                    <p className="mt-1.5 text-sm text-white">
                      <span className="text-white/60">Reported user:</span>{" "}
                      <Link
                        to="/u/$username"
                        params={{ username: r.reported_username }}
                        className="font-semibold text-white underline-offset-2 hover:text-[#FE2C55] hover:underline"
                      >
                        @{r.reported_username}
                      </Link>{" "}
                      <span className="text-white/60">· Reported by</span>{" "}
                      <Link
                        to="/u/$username"
                        params={{ username: r.reporter_username }}
                        className="font-semibold text-white underline-offset-2 hover:underline"
                      >
                        @{r.reporter_username}
                      </Link>
                    </p>

                    {r.target_text && (
                      <p className="mt-2 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white/90">
                        {r.target_text}
                      </p>
                    )}

                    {r.details && (
                      <p className="mt-1.5 line-clamp-3 text-sm text-white/70">“{r.details}”</p>
                    )}

                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-white/55">
                      <span>{when(r.created_at)}</span>
                      {targetLink && (
                        <a
                          href={targetLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-sky-400 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" /> Open reported content
                        </a>
                      )}
                    </div>
                  </div>

                  {r.thumbnail_url && (
                    <img
                      src={r.thumbnail_url}
                      alt="Reported thumbnail"
                      className="h-20 w-20 shrink-0 rounded-lg border border-white/15 object-cover"
                    />
                  )}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    className="gap-1.5 bg-[#FE2C55] text-white hover:bg-[#e9274d]"
                    disabled={busy === `ban-${r.id}`}
                    onClick={() =>
                      void run(
                        `ban-${r.id}`,
                        () =>
                          adminBanReportedUser(
                            r.id,
                            null,
                            true,
                            `Report: ${reasonLabel(r.reason)}`,
                          ),
                        `@${r.reported_username} banned`,
                      )
                    }
                  >
                    <Ban className="h-3.5 w-3.5" /> Ban User
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 border border-white/15 bg-black text-white/80 hover:bg-white/10 hover:text-white"
                    disabled={busy === `dismiss-${r.id}`}
                    onClick={() =>
                      void run(
                        `dismiss-${r.id}`,
                        () => adminDismissReport(r.id),
                        "Report dismissed",
                      )
                    }
                  >
                    <X className="h-3.5 w-3.5" /> Dismiss Report
                  </Button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {tab === "hidden" && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Hidden / Taken Down</h2>
          <SafetyScanPanel onDone={() => void refresh()} />
          {hiddenItems.length === 0 && <Empty text="Nothing is hidden. Nice." />}
          {hiddenItems.map((h) => (
            <article
              key={`${h.content_type}-${h.content_id}`}
              className="rounded-xl border border-border bg-card p-3"
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <EyeOff className="h-4 w-4 text-destructive" />
                    {h.reason || "Breaks Coolerup rules"}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {h.content_type.replaceAll("_", " ")}
                    </span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {h.status || "hidden"}
                    </span>
                  </p>
                  <p className="mt-1 text-sm">
                    {h.username ? (
                      <Link
                        to="/u/$username"
                        params={{ username: h.username }}
                        className="font-semibold underline-offset-2 hover:underline"
                      >
                        @{h.username}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Unknown author</span>
                    )}
                    <span className="text-muted-foreground"> · {when(h.hidden_at)}</span>
                  </p>
                  {(h.preview || h.body) && (
                    <p className="mt-2 line-clamp-3 rounded-lg bg-muted px-3 py-2 text-sm">
                      {h.preview || h.body}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {h.likes} likes · {h.views} views · hidden by {h.banned_by || "Auto Ban"}
                  </p>
                </div>
                {h.thumbnail_url && (
                  <img
                    src={h.thumbnail_url}
                    alt="Taken down thumbnail"
                    className={`h-20 w-20 shrink-0 rounded-lg border border-border object-cover ${
                      h.thumbnail_blurred ? "blur-md" : ""
                    }`}
                  />
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="gap-1.5"
                  disabled={busy === `restore-${h.content_type}-${h.content_id}`}
                  onClick={() =>
                    void run(
                      `restore-${h.content_type}-${h.content_id}`,
                      () => adminRestoreHidden(h.content_type, h.content_id),
                      "Restored — it is back with the same likes and views",
                    )
                  }
                >
                  <Undo2 className="h-3.5 w-3.5" /> Restore
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}

      {tab === "review" && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Review Queue</h2>
          <p className="text-xs text-muted-foreground">
            Borderline content Auto Moderation was not sure about. It is still up right now. Approve
            keeps it up. Hide moves it to Hidden / Taken Down. Aim to clear these within 24 hours.
          </p>
          {reviewItems.length === 0 && <Empty text="Nothing needs review. Nice." />}
          {reviewItems.map((r) => (
            <article key={r.id} className="rounded-xl border border-border bg-card p-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <Clock className="h-4 w-4 text-amber-500" />
                    {r.reason || "Might break rules"}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      {(r.content_type || "content").replaceAll("_", " ")}
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600">
                      Level {r.level || 3}
                    </span>
                  </p>
                  <p className="mt-1 text-sm">
                    {r.username ? (
                      <Link
                        to="/u/$username"
                        params={{ username: r.username }}
                        className="font-semibold underline-offset-2 hover:underline"
                      >
                        @{r.username}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Unknown author</span>
                    )}
                    <span className="text-muted-foreground"> · {when(r.created_at)}</span>
                  </p>
                  {previewOf(r.payload) && (
                    <p className="mt-2 line-clamp-3 rounded-lg bg-muted px-3 py-2 text-sm">
                      {previewOf(r.payload)}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="gap-1.5"
                  disabled={busy === `review-approve-${r.id}`}
                  onClick={() =>
                    void run(
                      `review-approve-${r.id}`,
                      () => adminReviewDecide(r.id, "approve"),
                      "Approved — it stays up",
                    )
                  }
                >
                  <Check className="h-3.5 w-3.5" /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  className="gap-1.5"
                  disabled={busy === `review-hide-${r.id}`}
                  onClick={() =>
                    void run(
                      `review-hide-${r.id}`,
                      () => adminReviewDecide(r.id, "hide"),
                      "Hidden — moved to Hidden / Taken Down",
                    )
                  }
                >
                  <EyeOff className="h-3.5 w-3.5" /> Hide
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}

      {tab === "warnings" && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">Warnings</h2>
          <p className="text-xs text-muted-foreground">
            Level 2 warnings. The post stays up, the poster gets told to edit it. Three live
            warnings and the next one auto-hides.
          </p>
          {warningRows.length === 0 && <Empty text="No warnings handed out yet." />}
          {warningTally(warningRows).map((t) => (
            <article key={t.username} className="rounded-xl border border-border bg-card p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    <ShieldCheck className="h-4 w-4 text-amber-500" />
                    {t.username ? (
                      <Link
                        to="/u/$username"
                        params={{ username: t.username }}
                        className="underline-offset-2 hover:underline"
                      >
                        @{t.username}
                      </Link>
                    ) : (
                      "Unknown user"
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        t.live >= 3
                          ? "bg-destructive/15 text-destructive"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {t.live} live / {t.total} total
                    </span>
                  </p>
                  <ul className="mt-2 space-y-1">
                    {t.rows.map((w) => (
                      <li key={w.id} className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">
                          {w.reason || "Might break rules"}
                        </span>
                        {w.content_type ? ` · ${w.content_type.replaceAll("_", " ")}` : ""}
                        {` · ${when(w.created_at)}`}
                        {w.consumed ? " · used up" : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
          ))}
        </section>
      )}

      {tab === "bans" && (
        <section className="space-y-3">
          {bans.length === 0 && <Empty text="Nobody is banned or muted." />}
          {bans.map((b) => (
            <article
              key={b.id}
              className={`rounded-xl border p-3 ${b.active ? "border-destructive/40 bg-destructive/5" : "border-border bg-card opacity-70"}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                <Link
                  to="/u/$username"
                  params={{ username: b.username }}
                  className="hover:text-primary"
                >
                  @{b.username}
                </Link>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {b.kind}
                </span>
                {b.auto && (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                    auto
                  </span>
                )}
                <span className="text-xs font-normal text-muted-foreground">{banLength(b)}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {b.reason || "No reason recorded"}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {when(b.created_at)} · by {b.banned_by || "unknown"}
                {b.report_count ? ` · ${b.report_count} reports` : ""}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {!b.active && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy === `re-${b.id}`}
                    onClick={() =>
                      void run(
                        `re-${b.id}`,
                        () => adminBan(b.username, 24, false, "Re-banned by admin"),
                        `@${b.username} banned for 24h`,
                      )
                    }
                  >
                    <Clock className="h-3.5 w-3.5" /> Ban 24h
                  </Button>
                )}
                {b.active && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy === `un-${b.id}`}
                    onClick={() =>
                      void run(
                        `un-${b.id}`,
                        () => adminUnban(b.username),
                        `@${b.username} unbanned`,
                      )
                    }
                  >
                    <Undo2 className="h-3.5 w-3.5" /> Unban
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy === `p-${b.id}`}
                  onClick={() =>
                    void run(
                      `p-${b.id}`,
                      () => adminBan(b.username, null, true, "Permanent ban by admin"),
                      `@${b.username} permanently banned`,
                    )
                  }
                >
                  <Ban className="h-3.5 w-3.5" /> Permanent
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}

      {tab === "log" && (
        <section className="space-y-2">
          {log.length === 0 && <Empty text="No moderation actions yet." />}
          {log.map((l) => (
            <article key={l.id} className="rounded-lg border border-border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold">{l.username ? `@${l.username}` : "unknown"}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {l.action}
                </span>
                {l.auto ? (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                    auto
                  </span>
                ) : (
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium">
                    manual
                  </span>
                )}
                {l.is_permanent && (
                  <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] font-medium text-destructive">
                    permanent
                  </span>
                )}
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {when(l.created_at)}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {l.reason || "—"}
                {l.report_count ? ` · ${l.report_count} reports` : ""} · by {l.actor || "system"}
              </p>
            </article>
          ))}
        </section>
      )}

      {tab === "coins" && (
        <section className="space-y-3">
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Open Venmo, find the payment whose note matches the order code, then approve it.
            Approving credits the coins once — double-clicking is safe.
          </p>
          {coinOrders.length === 0 && <Empty text="No Venmo orders yet." />}
          {coinOrders.map((order) => (
            <CoinOrderCard key={order.id} order={order} onReviewed={() => void refresh()} />
          ))}
        </section>
      )}

      {tab === "free" && (
        <section className="space-y-3">
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Everyone claiming the daily 10 free coins through Venmo, newest first. Updates live.
          </p>
          <FreeCoinClaimsPanel />
        </section>
      )}

      {tab === "payouts" && (
        <section className="space-y-3">
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Creators cash out diamonds, creator-fund earnings and gift income at $10 or more. Pay
            them in Venmo, then mark it paid so it leaves the queue.{" "}
            <Link to="/admin/payouts" className="font-semibold text-primary hover:underline">
              Open the full page
            </Link>
          </p>
          <PayoutsPanel />
        </section>
      )}

      {tab === "tiktok" && (
        <section className="space-y-3">
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Coolerup pulls TikTok videos into the library on a schedule. We store the share link and
            cover and play the clip through TikTok&rsquo;s own embed — no files are rehosted.
            Changes here apply to the next run.
          </p>
          <TikTokSyncPanel />
        </section>
      )}

      {tab === "ageverify" && <AgeVerificationAdminPanel />}
      {tab === "verification" && <AccountVerificationAdmin />}

      {tab === "kids" && <KidsSafeAdminPanel />}

      {tab === "update" && (
        <section className="space-y-4">
          <article
            className={`rounded-xl border p-4 ${
              status?.maintenance
                ? "border-destructive/40 bg-destructive/5"
                : "border-border bg-card"
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                  status?.maintenance ? "bg-destructive/15" : "bg-primary/15"
                }`}
              >
                <Power
                  className={`h-5 w-5 ${status?.maintenance ? "text-destructive" : "text-primary"}`}
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  {status?.maintenance ? "App is shut down" : "App is live"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {status?.maintenance
                    ? "Everyone sees a holding page instead of the app — except @drewmclawhorn3, who can keep using the app and bring it back up right here."
                    : "Turn this on before you publish an update. Every open tab shuts down within ~15 seconds (except @drewmclawhorn3), and comes back on its own when you turn it off."}
                </p>
                {status?.updatedAt && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    changed {when(status.updatedAt)}
                  </p>
                )}
              </div>
            </div>

            <label
              className="mt-4 block text-xs font-medium text-muted-foreground"
              htmlFor="maintenance-message"
            >
              Message shown to users
            </label>
            <textarea
              id="maintenance-message"
              value={statusMsg}
              onChange={(e) => setStatusMsg(e.target.value)}
              rows={2}
              placeholder={DEFAULT_MAINTENANCE_MESSAGE}
              className="mt-1 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />

            <Button
              className="mt-3 w-full"
              variant={status?.maintenance ? "default" : "destructive"}
              disabled={statusBusy || status === null}
              onClick={() => void toggleMaintenance(!status?.maintenance)}
            >
              {statusBusy
                ? "Working…"
                : status?.maintenance
                  ? "Bring the app back up"
                  : "Shut the app down"}
            </Button>
          </article>

          <article className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-semibold">Automatic shutdown on new builds</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Every build carries an id. When a newer one is published, open tabs shut down and
              reload themselves into it — no switch to flip. This build:{" "}
              <code className="rounded bg-muted px-1">{appBuildId()}</code>
            </p>
          </article>
        </section>
      )}
    </main>
  );
}

function CoinOrderCard({ order, onReviewed }: { order: AdminVenmoOrder; onReviewed: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  const reviewable = order.status === "submitted" || order.status === "awaiting_payment";

  async function review(action: "approve" | "reject") {
    setBusy(action);
    try {
      const payload: { orderId: string; action: "approve" | "reject"; note?: string } = {
        orderId: order.id,
        action,
      };
      const trimmed = note.trim();
      if (trimmed) payload.note = trimmed;

      const result = await adminReviewCoinVenmoOrder({ data: payload });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(
        action === "approve"
          ? result.alreadyPaid
            ? "Already credited"
            : `+${result.coins.toLocaleString()} coins credited`
          : "Order rejected",
      );
      setNote("");
      onReviewed();
    } catch {
      toast.error("Couldn't review that order");
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <Coins className="h-4 w-4 text-yellow-500" />
        <code className="font-mono">{order.reference_code}</code>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {venmoStatusLabel(order.status)}
        </span>
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {usdFromCents(order.amount_cents)} · {order.coins.toLocaleString()} coins
        </span>
      </div>

      <p className="mt-1 text-sm">
        <Link
          to="/u/$username"
          params={{ username: order.username ?? "" }}
          className="font-semibold hover:text-primary"
        >
          @{order.username ?? "unknown"}
        </Link>
        {order.payer_handle && (
          <span className="text-muted-foreground">
            {" "}
            paid from <span className="font-semibold text-foreground">@{order.payer_handle}</span>
          </span>
        )}
      </p>

      {order.venmo_note && (
        <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">“{order.venmo_note}”</p>
      )}
      {order.admin_note && (
        <p className="mt-1 text-xs text-muted-foreground">Note: {order.admin_note}</p>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">
        {when(order.created_at)}
        {order.reviewed_at ? ` · reviewed ${when(order.reviewed_at)}` : ""}
      </p>

      {reviewable && (
        <>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note (shown to the buyer)"
            className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy !== null}
              className="gap-1.5"
              onClick={() => void review("approve")}
            >
              <Check className="h-3.5 w-3.5" /> Approve &amp; credit
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={busy !== null}
              className="gap-1.5"
              onClick={() => void review("reject")}
            >
              <X className="h-3.5 w-3.5" /> Reject
            </Button>
          </div>
        </>
      )}
    </article>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}
