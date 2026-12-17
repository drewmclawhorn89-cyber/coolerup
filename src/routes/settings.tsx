import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  ChevronRight,
  CreditCard,
  Gem,
  Lock,
  LogOut,
  Music,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { KidsPinModal } from "@/components/KidsPinModal";
import { EditProfileDialog } from "@/components/EditProfileDialog";
import { refreshProfile, useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { readBool, readPref } from "@/lib/prefs";
import { THEME_CHANGED_EVENT, saveAccountTheme } from "@/lib/themeAccount";
import { SHOW_MATURE_PREF, setShowMatureVideos } from "@/lib/matureVideos";
import { AgeVerificationDialog } from "@/components/AgeVerificationDialog";
import { useAgeVerification } from "@/lib/ageVerification";
import { getFirebaseConfigSummary } from "@/lib/firebase";
import { normalizePhone } from "@/lib/phone";
import { useShowOnlineSetting } from "@/lib/onlineStatus";
import { PanelSkeleton } from "@/components/Skeletons";
import { setLowDataMode, useLowDataMode } from "@/lib/network";
import { LoginMethods } from "@/components/LoginMethods";
import { SwitchAccount } from "@/components/SwitchAccount";
import { DownloadApp } from "@/components/DownloadApp";
import { AccountVerification } from "@/components/AccountVerification";
import { ProfileVisibilitySettings } from "@/components/ProfileVisibilitySettings";
import { CreatorSubscriptionSettings } from "@/components/CreatorSubscriptionSettings";
import { setAutoNextEnabled, useAutoNext } from "@/lib/autoNext";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import {
  fetchAllowMessagesFromEveryone,
  readAllowMessagesFromEveryoneLocal,
  syncAllowMessagesFromEveryone,
} from "@/lib/dmMedia";
import {
  fetchPrivateAccount,
  PRIVATE_ACCOUNT_CHANGED_EVENT,
  setPrivateAccount as savePrivateAccountSetting,
} from "@/lib/privateAccount";
import {
  backgroundPlayPlan,
  clearDeviceSubscription,
  getSubscription,
  hasBackgroundPlayAccess,
  offlinePlan,
  planById,
  useOfflineUnlocked,
  usePlanEntitlementSync,
  useSubscription,
} from "@/lib/subscriptions";
import { useTrial } from "@/lib/trial";
import { refreshAccountSubscription } from "@/lib/accountSubscriptions";
import { lifetimePlanLabel, refreshLifetime } from "@/lib/subscription";
import { OfflinePaywallDialog } from "@/components/OfflinePaywallDialog";
import {
  MAX_OFFLINE_BYTES,
  MAX_OFFLINE_VIDEOS,
  clearAllDownloads,
  formatStorage,
  getOfflineUsage,
  onOfflineChange,
  type OfflineUsage,
} from "@/lib/offline";
import { syncOfflineLibrary, type OfflineSyncProgress } from "@/lib/offlineAutoDownload";
import { setOfflineModeOn, useOfflineMode } from "@/lib/offlineMode";
import { ThemePicker } from "@/components/ThemePicker";
import { TikTokLinkedAccounts } from "@/components/TikTokLinkedAccounts";
import { QUALITY_OPTIONS, useVideoQuality } from "@/lib/videoQuality";
import {
  BACKGROUND_PLAY_HELP,
  isMediaSessionSupported,
  setBackgroundPlayEnabled,
  useBackgroundPlay,
} from "@/lib/backgroundPlay";
import {
  announcePushPref,
  disablePushSubscription,
  ensurePushSubscription,
  pushConfigured,
  pushDiagnostics,
  pushPermission,
  pushStatus,
  sendTestPush,
} from "@/lib/push-client";

// Subscriptions moved out of the top tab row and into Settings. Lazy-loaded so
// the payment sheet code isn't part of the settings bundle.
const SubscriptionsPanel = lazy(() =>
  import("@/components/SubscriptionsPanel").then((m) => ({ default: m.SubscriptionsPanel })),
);

const MoreSettings = lazy(() =>
  import("@/components/MoreSettings").then((m) => ({ default: m.MoreSettings })),
);

export const Route = createFileRoute("/settings")({
  staticData: { sitemap: false },
  // `?subscriptions=1` opens the plans screen directly — used by upgrade CTAs
  // elsewhere in the app (e.g. the Music tab's locked Downloaded tab).
  validateSearch: (search: Record<string, unknown>): { subscriptions?: boolean } =>
    search["subscriptions"] === true ||
    search["subscriptions"] === "1" ||
    typeof search["app_sub_session"] === "string" ||
    search["app_sub_canceled"] === "1" ||
    search["app_sub_canceled"] === true
      ? { subscriptions: true }
      : {},
  head: () => ({
    meta: [
      { title: "Settings — Coolerup" },
      { name: "description", content: "Manage your Coolerup profile and account settings." },
      { property: "og:title", content: "Settings — Coolerup" },
      { property: "og:description", content: "Manage your Coolerup profile and account settings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: Settings,
});

function Settings() {
  const auth = useAuth();
  // Live ID-check status. The 16+ account check and the 18+ adult check are
  // separate approvals, so each row below reads its own status.
  const {
    status: accountStatus,
    adultStatus: ageStatus,
    loading: ageLoading,
    approved: ageAdult,
    idRequired: accountIdRequired,
  } = useAgeVerification(Boolean(auth.user));
  // Playback quality is a device preference (localStorage `video_quality`).
  const { quality: videoQuality, setQuality: setVideoQuality } = useVideoQuality();
  // Low Data Mode: lower quality video first, no auto-play, smaller images.
  const lowDataMode = useLowDataMode();
  const autoNext = useAutoNext();
  const avatarThumb = useCompressedThumbnail(auth.avatar, { maxDim: 160 });
  // Background play is a VIP perk; the toggle only moves for entitled plans.
  usePlanEntitlementSync(auth.handle);
  const backgroundPlay = useBackgroundPlay();
  const backgroundUnlocked = hasBackgroundPlayAccess(auth.handle);
  const [mediaSessionReady, setMediaSessionReady] = useState(false);
  useEffect(() => {
    setMediaSessionReady(isMediaSessionSupported());
  }, []);
  const subscription = useSubscription(auth.handle);
  const trial = useTrial(auth.handle);
  const offlineUnlocked = useOfflineUnlocked(auth.handle);
  const offlineMode = useOfflineMode();
  const [editing, setEditing] = useState(false);
  const [kidsPinOpen, setKidsPinOpen] = useState(false);
  // Subscriptions used to be its own top tab; it now opens from inside Settings.
  const { subscriptions: openSubscriptions } = Route.useSearch();
  const [showSubscriptions, setShowSubscriptions] = useState(Boolean(openSubscriptions));
  useEffect(() => {
    if (openSubscriptions) setShowSubscriptions(true);
  }, [openSubscriptions]);
  const [restoringSubscription, setRestoringSubscription] = useState(false);

  /** Refresh cached subscription and lifetime status for the signed-in account. */
  const handleRestoreSubscription = async () => {
    if (!auth.handle) {
      toast.error("Sign in to restore a subscription");
      return;
    }
    setRestoringSubscription(true);
    try {
      const [accountRow] = await Promise.all([
        refreshAccountSubscription(auth.handle),
        refreshLifetime(auth.handle),
      ]);
      if (accountRow) {
        clearDeviceSubscription(auth.handle);
      }
      const current = getSubscription(auth.handle);
      if (current && current.status === "active") {
        const label = current.isLifetime
          ? lifetimePlanLabel(current.planId)
          : (planById(current.planId)?.label ?? current.planId);
        toast.success(`Subscription synced: ${label}`);
      } else {
        toast.message("No active subscription found for this account");
      }
    } catch {
      toast.error("Couldn't reach the server. Try again.");
    } finally {
      setRestoringSubscription(false);
    }
  };

  const savePhone = async () => {
    const trimmed = phone.trim();
    const normalized = trimmed ? normalizePhone(trimmed) : "";
    if (trimmed && !normalized) {
      toast.error("Enter a valid phone number with country code, e.g. +1 555 123 4567");
      return;
    }
    if (!auth.user) {
      toast.error("Sign in to save your phone number");
      return;
    }
    // Saved on the account (private sign-in details), so it follows you to every device.
    const { error } = await supabase.auth.updateUser({
      data: { contact_phone: normalized || null },
    });
    if (error) {
      toast.error("Couldn't save your phone number. Try again.");
      return;
    }
    try {
      localStorage.removeItem("settings:phone");
    } catch {
      /* ignore */
    }
    setPhone(normalized ?? "");
    toast.success(normalized ? "Phone number saved to your account" : "Phone number cleared");
  };
  const saveLinks = () => {
    try {
      localStorage.setItem("settings:tiktok", tiktokLink);
      localStorage.setItem("settings:instagram", instagramLink);
      localStorage.setItem("settings:youtube", youtubeLink);
    } catch {
      /* private mode / quota - the toast below still confirms the intent */
    }
    toast.success("Links saved to profile");
  };
  // Username edit
  const [newHandle, setNewHandle] = useState("");
  const [updatingHandle, setUpdatingHandle] = useState(false);

  // Blocked users
  const [blocked, setBlocked] = useState<string[]>([]);
  const [blockTarget, setBlockTarget] = useState("");
  const [blocking, setBlocking] = useState(false);
  const [privateAccount, setPrivateAccount] = useState(false);
  const [phone, setPhone] = useState("");
  const [tiktokLink, setTiktokLink] = useState("");
  const [instagramLink, setInstagramLink] = useState("");
  const [youtubeLink, setYoutubeLink] = useState("");
  const [showOfflinePaywall, setShowOfflinePaywall] = useState(false);
  const [offlineUsage, setOfflineUsage] = useState<OfflineUsage | null>(null);
  const [clearingDownloads, setClearingDownloads] = useState(false);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [offlineSyncProgress, setOfflineSyncProgress] = useState<OfflineSyncProgress | null>(null);
  // Notifications (simple toggle stored in localStorage as prototype)
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("settings:notifications") !== "false";
    } catch (e) {
      return true;
    }
  });
  // Live push diagnostics so a misconfiguration is visible instead of silent.
  const [pushState, setPushState] = useState<{
    configured: boolean;
    devices: number;
    source?: string;
  } | null>(null);
  const [testingPush, setTestingPush] = useState(false);
  const [deviceHint, setDeviceHint] = useState<string | null>(null);
  const [lastTest, setLastTest] = useState<string | null>(null);
  const [allowMessagesFromEveryone, setAllowMessagesFromEveryone] = useState(() =>
    readAllowMessagesFromEveryoneLocal(),
  );
  useEffect(() => {
    if (!auth.user?.id) return;
    let active = true;
    void fetchAllowMessagesFromEveryone(auth.user.id).then((enabled) => {
      if (active) setAllowMessagesFromEveryone(enabled);
    });
    return () => {
      active = false;
    };
  }, [auth.user?.id]);
  const [showOnline, setShowOnline] = useShowOnlineSetting();
  // 18+ feed visibility. ON by default; OFF hides every mature video.
  const [showMature, setShowMature] = useState(() => readBool(SHOW_MATURE_PREF, true));
  // Real-ID check for 18+ videos: a birthday alone is not proof.
  const [ageDialogOpen, setAgeDialogOpen] = useState(false);
  // Theme (synced to Supabase account by user_id across devices)
  const [theme, setTheme] = useState<string>(() => readPref("theme", "dark"));
  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const next = (event as CustomEvent<{ theme?: string }>).detail?.theme;
      setTheme(next || readPref("theme", "dark"));
    };
    window.addEventListener(THEME_CHANGED_EVENT, onThemeChanged);
    return () => window.removeEventListener(THEME_CHANGED_EVENT, onThemeChanged);
  }, []);
  const [savingPrivateAccount, setSavingPrivateAccount] = useState(false);
  useEffect(() => {
    if (!auth.user?.id) {
      setPrivateAccount(false);
      return;
    }
    let active = true;
    void fetchPrivateAccount(auth.user.id).then((enabled) => {
      if (active) setPrivateAccount(enabled);
    });
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string; isPrivate?: boolean }>).detail;
      if (!detail?.userId || detail.userId === auth.user?.id) {
        if (typeof detail?.isPrivate === "boolean") {
          setPrivateAccount(detail.isPrivate);
        }
      }
    };
    window.addEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(PRIVATE_ACCOUNT_CHANGED_EVENT, onChanged);
    };
  }, [auth.user?.id]);
  useEffect(() => {
    try {
      {
        const meta = auth.user?.user_metadata as Record<string, unknown> | undefined;
        const saved =
          typeof meta?.["contact_phone"] === "string" ? (meta["contact_phone"] as string) : "";
        setPhone(saved || auth.user?.phone || localStorage.getItem("settings:phone") || "");
      }
      setTiktokLink(localStorage.getItem("settings:tiktok") || "");
      setInstagramLink(localStorage.getItem("settings:instagram") || "");
      setYoutubeLink(localStorage.getItem("settings:youtube") || "");
    } catch {
      /* private mode / disabled storage - fall back to the defaults above */
    }
  }, [auth.ready, auth.handle, auth.user?.phone]);

  /** Refresh the storage meter whenever downloads change. */
  const refreshOfflineUsage = useCallback(async () => {
    try {
      setOfflineUsage(await getOfflineUsage());
    } catch {
      setOfflineUsage(null);
    }
  }, []);

  useEffect(() => {
    void refreshOfflineUsage();
    return onOfflineChange(() => void refreshOfflineUsage());
  }, [refreshOfflineUsage]);

  /** Download liked/saved videos now, with progress in the Offline card. */
  const runOfflineSync = useCallback(async () => {
    if (!offlineUnlocked || syncingOffline) return;
    setSyncingOffline(true);
    try {
      const result = await syncOfflineLibrary(auth.handle, auth.user?.id, setOfflineSyncProgress);
      await refreshOfflineUsage();
      if (result.downloaded > 0) {
        toast.success(
          `Downloaded ${result.downloaded} video${result.downloaded === 1 ? "" : "s"} for offline`,
        );
      }
      if (result.capped) {
        toast.warning("Offline library is full. Remove a saved video to download another.");
      }
    } catch {
      toast.error("Couldn't update offline downloads.");
    } finally {
      setSyncingOffline(false);
      setOfflineSyncProgress(null);
    }
  }, [auth.handle, auth.user?.id, offlineUnlocked, refreshOfflineUsage, syncingOffline]);

  const toggleOffline = () => {
    // Paid subscribers only. Free accounts get the subscribe popup and nothing
    // is downloaded.
    if (!offlineUnlocked) {
      setShowOfflinePaywall(true);
      return;
    }
    const newVal = !offlineMode;
    setOfflineModeOn(newVal);

    if (newVal) {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }
      void runOfflineSync();
    }
    toast.success(
      newVal ? "Offline mode: ON - liked and saved videos will download" : "Offline mode: OFF",
    );
  };

  const clearDownloads = async () => {
    if (clearingDownloads) return;
    if (!window.confirm("Delete all downloaded videos? This frees offline storage.")) return;
    setClearingDownloads(true);
    try {
      await clearAllDownloads();
      await refreshOfflineUsage();
      toast.success("Downloads cleared");
    } catch {
      toast.error("Couldn't clear downloads.");
    } finally {
      setClearingDownloads(false);
    }
  };
  useEffect(() => {
    setNewHandle(auth.handle ?? "");
  }, [auth.handle]);

  useEffect(() => {
    if (!auth.user) return;
    let cancelled = false;
    pushStatus()
      .then((s) => {
        if (!cancelled) setPushState(s);
      })
      .catch(() => {
        if (!cancelled) setPushState({ configured: false, devices: 0, source: "none" });
      });
    pushDiagnostics()
      .then((d) => {
        if (!cancelled) setDeviceHint(d.hint);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [auth.user?.id]);

  useEffect(() => {
    if (!auth.user) return;
    // load blocked users
    supabase
      .from("blocked_users")
      .select("blocked_username")
      .eq("blocker_id", auth.user.id)
      .then(({ data, error }) => {
        if (error) return;
        setBlocked((data ?? []).map((r) => r.blocked_username).filter((u): u is string => !!u));
      });
  }, [auth.user?.id]);

  const saveHandle = async () => {
    if (!auth.user) return;
    const handle = (newHandle || "").trim().replace(/^@/, "").toLowerCase();
    if (!handle.match(/^[a-z0-9._]{1,40}$/)) {
      toast.error(
        "Handles may contain only lowercase letters, numbers, dots, and underscores (1-40 chars)",
      );
      return;
    }
    if (handle === auth.handle) {
      toast("No change");
      return;
    }
    setUpdatingHandle(true);
    try {
      const { error } = await supabase.from("profiles").update({ handle }).eq("id", auth.user.id);
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          toast.error(`@${handle} is already taken`);
        } else {
          toast.error(error.message || "Couldn't update handle");
        }
        return;
      }
      toast.success("Handle updated");
      refreshProfile();
    } finally {
      setUpdatingHandle(false);
    }
  };

  const doBlock = async (username: string) => {
    if (!auth.user || !username) return;
    setBlocking(true);
    const blockedUsername = username.trim().replace(/^@/, "").toLowerCase();
    try {
      // Check user exists
      const { data: profile } = await supabase
        .from("profiles")
        .select("id, handle")
        .eq("handle", blockedUsername)
        .maybeSingle();
      if (!profile) {
        toast.error(`@${blockedUsername} not found`);
        return;
      }
      const { error } = await supabase.from("blocked_users").insert({
        blocker_id: auth.user.id,
        blocker_username: auth.handle ?? "",
        blocked_username: blockedUsername,
      });
      if (error) {
        toast.error(error.message || "Couldn't block user");
        return;
      }
      setBlocked((b) => [...b, blockedUsername]);
      setBlockTarget("");
      toast.success(`@${blockedUsername} blocked`);
    } finally {
      setBlocking(false);
    }
  };

  const doUnblock = async (username: string) => {
    if (!auth.user) return;
    const uname = username.trim().replace(/^@/, "").toLowerCase();
    const { error } = await supabase
      .from("blocked_users")
      .delete()
      .eq("blocker_id", auth.user.id)
      .eq("blocked_username", uname);
    if (error) {
      toast.error("Couldn't unblock");
      return;
    }
    setBlocked((b) => b.filter((x) => x !== uname));
    toast.success(`@${uname} unblocked`);
  };

  const toggleNotifications = async (v: boolean) => {
    setNotificationsEnabled(v);
    try {
      localStorage.setItem("settings:notifications", v ? "true" : "false");
    } catch {
      /* private mode / quota - the in-memory toggle still applies */
    }

    if (v) {
      if (pushPermission() === "unsupported") {
        toast.success("Notifications enabled in-app");
        announcePushPref(true);
        return;
      }
      if (!pushConfigured()) {
        toast.error(
          "Out-of-app push isn't configured yet (missing VAPID key). In-app alerts only.",
        );
        announcePushPref(true);
        return;
      }
      const ok = await ensurePushSubscription();
      if (ok) {
        toast.success("Notifications enabled — you'll get alerts even when the app is closed");
        pushStatus()
          .then(setPushState)
          .catch(() => undefined);
      } else if (pushPermission() === "denied") {
        toast.error("Notifications are blocked in your browser settings");
      } else {
        toast.error("Couldn't register this device for push. Try again.");
      }
    } else {
      await disablePushSubscription();
      toast.success("Notifications disabled");
    }
    announcePushPref(v);
  };
  const runPushTest = async () => {
    setTestingPush(true);
    setLastTest(null);
    try {
      const status = await pushStatus().catch(() => null);
      if (status) setPushState(status);
      const diag = await pushDiagnostics().catch(() => null);
      if (diag) setDeviceHint(diag.hint);

      if (!status?.configured) {
        setLastTest(
          `configured=false devices=${status?.devices ?? "?"} endpoint=${diag?.endpointHost ?? "none"}`,
        );
        toast.error("Server push isn't configured (missing VAPID keys). Add them and redeploy.");
        return;
      }
      if (!status.devices) {
        setLastTest(`configured=true devices=0 endpoint=${diag?.endpointHost ?? "none"}`);
        toast.error("No device registered yet — tap Enable above and allow notifications.");
        return;
      }
      const res = await sendTestPush();
      setLastTest(
        `configured=${res.configured} devices=${status.devices} sent=${res.sent} source=${status.source} endpoint=${diag?.endpointHost ?? "none"}`,
      );
      if (res.sent > 0) {
        toast.success(
          `Test sent to ${res.sent} device${res.sent === 1 ? "" : "s"} — check your tray`,
        );
      } else {
        toast.error(
          "Test couldn't be delivered. The saved subscription may be stale — tap Enable again.",
        );
      }
    } catch (e) {
      setLastTest(`error: ${e instanceof Error ? e.message : "unknown"}`);
      toast.error("Test notification failed to send");
    } finally {
      setTestingPush(false);
    }
  };
  const changeTheme = (t: string) => {
    setTheme(t);
    void saveAccountTheme(auth.user?.id, t);
    toast.success(`Theme: ${t}`);
  };
  if (auth.ready && !auth.user) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <p className="font-display text-2xl">Settings</p>
        <p className="max-w-sm text-muted-foreground">
          Sign in to manage your profile, username, and account preferences.
        </p>
        <Button onClick={auth.signIn}>Sign in</Button>
        <div className="w-full max-w-sm">
          <DownloadApp />
        </div>
        <Link to="/" className="text-sm text-muted-foreground">
          Back to home
        </Link>
      </div>
    );
  }

  // Subscriptions screen, opened from the Settings list.
  if (showSubscriptions) {
    return (
      <div className="min-h-dvh w-full bg-background pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] text-white">
        <div className="mx-auto max-w-xl">
          <div className="flex items-center gap-3 px-4 pt-6">
            <button
              onClick={() => setShowSubscriptions(false)}
              aria-label="Back to settings"
              className="text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-display text-2xl text-white">Subscriptions</h1>
          </div>
          <Suspense fallback={<PanelSkeleton />}>
            <SubscriptionsPanel
              handle={auth.handle}
              userId={auth.user?.id}
              isAdmin={auth.isAdmin}
              onSignIn={auth.signIn}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-background px-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-[calc(1.5rem+env(safe-area-inset-top))] text-white">
      <div className="mx-auto max-w-xl space-y-6">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label="Back to home" className="text-white">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="font-display text-2xl text-white">Settings</h1>
        </div>

        <DownloadApp />

        <div className="rounded-2xl border bg-card p-4">
          <div className="flex items-center gap-4">
            {avatarThumb ? (
              <img
                src={avatarThumb}
                alt={auth.name ?? "Profile avatar"}
                loading="lazy"
                decoding="async"
                className="h-14 w-14 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary font-display text-xl uppercase text-primary-foreground">
                {auth.name?.[0] ?? "U"}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-bold">{auth.name ?? "Your profile"}</p>
              <p className="text-sm text-muted-foreground">@{auth.handle ?? "your-handle"}</p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
            <Button
              variant="outline"
              className="w-full justify-start"
              onClick={() => setEditing(true)}
            >
              <Pencil className="mr-2 h-4 w-4" />
              Edit profile
            </Button>

            {auth.handle && (
              <Link
                to="/u/$username"
                params={{ username: auth.handle }}
                className="flex w-full items-center justify-start rounded-md border border-white/25 bg-white px-4 py-2 text-sm font-medium text-black"
              >
                <UserRound className="mr-2 h-4 w-4" />
                View profile
              </Link>
            )}

            <Button variant="outline" className="w-full justify-start" onClick={auth.signOut}>
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </Button>
          </div>
        </div>
        <SwitchAccount />
        <LoginMethods />
        <AccountVerification />
        <CreatorSubscriptionSettings />

        {auth.isAdmin && (
          <Link
            to="/beta"
            className="flex w-full items-center justify-between rounded-2xl border bg-card px-4 py-4 text-sm font-semibold"
          >
            <span>🧪 Beta — private test area</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </Link>
        )}

        {/* Earnings — the only way into /wallet and /creator, so it has to be here */}
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">Earnings</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your diamonds, creator-fund earnings, gifts and cashouts.
          </p>
          <div className="mt-3 space-y-2">
            <Link
              to="/wallet"
              className="flex w-full items-center justify-between rounded-md border border-white/25 bg-white px-4 py-3 text-sm font-medium text-black"
            >
              <span className="flex items-center gap-2">
                <Gem className="h-4 w-4" /> Balance &amp; cash out
              </span>
              <ChevronRight className="h-4 w-4 text-black/70" />
            </Link>
            <Link
              to="/creator"
              className="flex w-full items-center justify-between rounded-md border border-white/25 bg-white px-4 py-3 text-sm font-medium text-black"
            >
              <span className="flex items-center gap-2">
                <Banknote className="h-4 w-4" /> Creator dashboard
              </span>
              <ChevronRight className="h-4 w-4 text-black/70" />
            </Link>
          </div>
        </div>

        {/* Subscriptions (moved here from the top tab row) */}
        <div className="rounded-2xl border border-white/20 bg-card p-4 text-white">
          <h2 className="font-semibold text-white">Subscriptions</h2>
          <p className="mt-1 text-sm text-white/70">
            All plans are free — unlock Plus (100), Pro (200), or VIP (300 followers).
          </p>
          <button
            type="button"
            onClick={() => setShowSubscriptions(true)}
            className="mt-3 flex w-full items-center justify-between rounded-md border border-white/25 bg-white/10 px-4 py-3 text-left text-sm font-medium text-white"
          >
            <span className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-white" />
              {subscription?.status === "active"
                ? subscription.isLifetime
                  ? lifetimePlanLabel(subscription.planId)
                  : (planById(subscription.planId)?.label ?? "Active")
                : trial.active && trial.planId
                  ? `${planById(trial.planId)?.label ?? trial.planId} (Free trial · ${trial.label} left)`
                  : subscription?.status === "pending"
                    ? "Payment pending"
                    : "View plans"}
            </span>
            <ChevronRight className="h-4 w-4 text-white/70" />
          </button>
          <button
            type="button"
            onClick={() => void handleRestoreSubscription()}
            disabled={restoringSubscription}
            className="mt-2 flex w-full items-center justify-between rounded-md border border-white/25 bg-white/10 px-4 py-3 text-left text-sm font-medium text-white disabled:opacity-60"
          >
            <span className="flex items-center gap-2">
              <RefreshCw
                className={`h-4 w-4 text-white ${restoringSubscription ? "animate-spin" : ""}`}
              />
              {restoringSubscription ? "Restoring\u2026" : "Restore Subscription"}
            </span>
            <span className="text-xs text-white/70">From your account</span>
          </button>
          <p className="mt-2 text-xs text-white/70">
            Your plan is saved to your account. Tap Restore Subscription if you don&apos;t see it
            after signing in on another device.
          </p>
        </div>

        {/* Username editor */}
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">Username</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your handle is how others find you. It must be unique.
          </p>
          <div className="mt-3 flex gap-2">
            <input
              value={newHandle}
              onChange={(e) => setNewHandle(e.target.value)}
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
            />
            <Button onClick={saveHandle} disabled={updatingHandle}>
              {updatingHandle ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>

        <ProfileVisibilitySettings />

        {/* Privacy / Private Account, Online status & Blocked users */}
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">Privacy</h2>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Private Account</p>
              <p className="mt-0.5 text-xs text-white/60">
                When your account is private, only people you approve can follow you and see your
                videos.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={privateAccount}
              aria-label="Private Account"
              disabled={savingPrivateAccount}
              onClick={() => {
                if (!auth.user?.id) {
                  toast.error("Sign in to change Private Account");
                  return;
                }
                const next = !privateAccount;
                setPrivateAccount(next);
                setSavingPrivateAccount(true);
                void savePrivateAccountSetting(auth.user.id, next, auth.handle).then((res) => {
                  setSavingPrivateAccount(false);
                  if (!res.ok) {
                    setPrivateAccount(!next);
                    toast.error(res.error ?? "Couldn't update Private Account");
                    return;
                  }
                  void refreshProfile();
                  toast.success(next ? "Private Account ON" : "Private Account OFF");
                });
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition disabled:opacity-60"
              style={{ backgroundColor: privateAccount ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: privateAccount ? "#000000" : "#ffffff",
                  transform: privateAccount ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Allow everyone to DM</p>
              <p className="mt-0.5 text-xs text-white/60">
                When off on a private account, only your approved followers can DM you.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allowMessagesFromEveryone}
              aria-label="Allow everyone to DM"
              onClick={() => {
                const next = !allowMessagesFromEveryone;
                setAllowMessagesFromEveryone(next);
                void syncAllowMessagesFromEveryone(auth.user?.id, next).then((res) => {
                  if (!res.ok) {
                    toast.error(res.error ?? "Couldn't update message privacy setting");
                    return;
                  }
                  toast.success(
                    next ? "Allow everyone to DM: ON" : "DMs restricted to followers when private",
                  );
                });
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition"
              style={{ backgroundColor: allowMessagesFromEveryone ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: allowMessagesFromEveryone ? "#000000" : "#ffffff",
                  transform: allowMessagesFromEveryone ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Show when I&apos;m online</p>
              <p className="mt-0.5 text-xs text-white/60">
                When off, others can&apos;t see when you&apos;re online or active, and you
                won&apos;t see theirs.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showOnline}
              aria-label="Show when I'm online"
              onClick={() => {
                const next = !showOnline;
                setShowOnline(next);
                toast.success(next ? "Online status ON" : "Online status OFF");
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition"
              style={{ backgroundColor: showOnline ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: showOnline ? "#000000" : "#ffffff",
                  transform: showOnline ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white">Show 18+ Videos</p>
              <p className="mt-0.5 text-xs text-white/60">
                When off, all 18+ mature videos are hidden from your feed.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showMature}
              aria-label="Show 18+ Videos"
              onClick={() => {
                const next = !showMature;
                setShowMature(next);
                setShowMatureVideos(next);
                toast.success(next ? "18+ videos shown" : "18+ videos hidden");
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition"
              style={{ backgroundColor: showMature ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: showMature ? "#000000" : "#ffffff",
                  transform: showMature ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
          {/* The 16+ account check is UK-only. This is a different approval
            from the 18+ adult check below: it only opens the app. Outside the
            UK it is not required, so the card only appears for accounts that
            need it or have already sent something. */}
          {(accountIdRequired || accountStatus !== "none") && (
            <div className="mt-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white">Account ID check (16+)</p>
                  <p className="mt-0.5 text-xs text-white/60">
                    {ageLoading
                      ? "Checking your account check…"
                      : accountStatus === "approved"
                        ? "Approved. This opens the app only — it does not unlock 18+ videos or Dating."
                        : accountStatus === "pending"
                          ? "Your ID is being reviewed. The app unlocks once it's approved."
                          : accountStatus === "rejected"
                            ? "Your last account ID check was rejected. Submit a new photo to try again."
                            : "UK accounts must upload a government ID and a selfie to open the app."}
                  </p>
                </div>
                <span
                  className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor:
                      accountStatus === "approved"
                        ? "#22c55e"
                        : accountStatus === "pending"
                          ? "#FFC107"
                          : accountStatus === "rejected"
                            ? "#FE2C55"
                            : "#333",
                    color: accountStatus === "pending" ? "#000" : "#fff",
                  }}
                >
                  {ageLoading
                    ? "…"
                    : accountStatus === "approved"
                      ? "Approved"
                      : accountStatus === "pending"
                        ? "In review"
                        : accountStatus === "rejected"
                          ? "Rejected"
                          : "Not verified"}
                </span>
              </div>
            </div>
          )}
          {/* Real-ID verification for 18+ videos. A typed birthday is self-reported,
            so adult content stays locked until a moderator approves an ID. This
            approval is separate from the 16+ account check above. */}
          <div className="mt-3 rounded-xl border border-white/20 bg-white/10 px-4 py-3 text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Verify your ID for 18+ videos</p>
                <p className="mt-0.5 text-xs text-white/60">
                  {ageLoading
                    ? "Checking your verification status…"
                    : ageStatus === "approved"
                      ? ageAdult
                        ? "Verified. You can watch 18+ videos."
                        : "Verified. 18+ videos stay locked until your ID shows you're 18."
                      : ageStatus === "pending"
                        ? "Your ID is being reviewed. 18+ videos unlock once it's approved."
                        : ageStatus === "rejected"
                          ? "Your last ID check was rejected. Submit a new photo to try again."
                          : "Upload a government ID and a selfie to unlock 18+ videos."}
                </p>
              </div>
              <span
                className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{
                  backgroundColor:
                    ageStatus === "approved"
                      ? "#22c55e"
                      : ageStatus === "pending"
                        ? "#FFC107"
                        : ageStatus === "rejected"
                          ? "#FE2C55"
                          : "#333",
                  color: ageStatus === "pending" ? "#000" : "#fff",
                }}
              >
                {ageLoading
                  ? "…"
                  : ageStatus === "approved"
                    ? "Verified"
                    : ageStatus === "pending"
                      ? "In review"
                      : ageStatus === "rejected"
                        ? "Rejected"
                        : "Not verified"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAgeDialogOpen(true)}
              className="mt-3 w-full rounded-full px-4 py-2 text-sm font-bold"
              style={{
                backgroundColor: ageStatus === "approved" ? "#fff" : "#FE2C55",
                color: ageStatus === "approved" ? "#000" : "#fff",
              }}
            >
              {ageStatus === "approved"
                ? "View verification"
                : ageStatus === "pending"
                  ? "View review status"
                  : "Verify my ID"}
            </button>
          </div>
          <AgeVerificationDialog open={ageDialogOpen} onOpenChange={setAgeDialogOpen} />
          <p className="mt-4 text-sm text-muted-foreground">Manage blocked users.</p>
          <div className="mt-3 flex gap-2">
            <input
              value={blockTarget}
              onChange={(e) => setBlockTarget(e.target.value)}
              placeholder="@username to block"
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
            />
            <Button onClick={() => doBlock(blockTarget)} disabled={blocking}>
              {blocking ? "Blocking..." : "Block"}
            </Button>
          </div>
          <div className="mt-3 space-y-2">
            {blocked.length === 0 ? (
              <p className="text-sm text-muted-foreground">No blocked users</p>
            ) : (
              blocked.map((b) => (
                <div
                  key={b}
                  className="flex items-center justify-between rounded-md border border-white/20 bg-white/10 px-3 py-2 text-white"
                >
                  <div className="text-sm">@{b}</div>
                  <button onClick={() => doUnblock(b)} className="text-sm font-semibold text-white">
                    Unblock
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Notifications */}
        <div className="rounded-2xl border bg-card p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-white" />
            <h2 className="font-semibold">Notifications</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Turn all notifications on or off.</p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => toggleNotifications(true)}
              className={`rounded-md px-3 py-2 font-medium ${notificationsEnabled ? "bg-white text-black" : "border border-white/25 bg-white/10 text-white"}`}
            >
              Enable
            </button>
            <button
              onClick={() => toggleNotifications(false)}
              className={`rounded-md px-3 py-2 font-medium ${!notificationsEnabled ? "bg-white text-black" : "border border-white/25 bg-white/10 text-white"}`}
            >
              Disable
            </button>
            <button
              onClick={runPushTest}
              disabled={testingPush}
              className="rounded-md border border-white/25 bg-white/10 px-3 py-2 font-medium text-white disabled:opacity-50"
            >
              {testingPush ? "Sending…" : "Send test"}
            </button>
          </div>
          {pushState && (
            <p className="mt-2 text-xs text-muted-foreground">
              {!pushState.configured
                ? "Out-of-app push is not configured on the server (missing VAPID keys)."
                : pushState.devices > 0
                  ? `Out-of-app push ready — ${pushState.devices} device${pushState.devices === 1 ? "" : "s"} registered (keys from ${pushState.source ?? "unknown"}).`
                  : "Push is configured, but this device isn't registered yet. Tap Enable."}
            </p>
          )}
          {deviceHint && <p className="mt-1 text-xs text-amber-500">{deviceHint}</p>}
          {lastTest && (
            <p className="mt-1 break-words font-mono text-[11px] text-muted-foreground">
              {lastTest}
            </p>
          )}
        </div>
        <div className="rounded-lg border bg-card p-6">
          <h2 className="font-semibold">Social Links - Add to Your Profile</h2>
          <p className="mt-1 text-sm text-muted-foreground"> add your links </p>
          <div className="mt-3 space-y-3">
            <div className="flex gap-2">
              <span className="flex items-center rounded-md border bg-muted px-3 text-sm">
                TikTok
              </span>
              <input
                value={tiktokLink}
                onChange={(e) => setTiktokLink(e.target.value)}
                placeholder="https://tiktok.com/@yourname"
                className="flex-1 rounded-md border bg-background p-2"
              />
            </div>
            <div className="flex gap-2">
              <span className="flex items-center rounded-md border bg-muted px-3 text-sm">IG</span>
              <input
                value={instagramLink}
                onChange={(e) => setInstagramLink(e.target.value)}
                placeholder="https://instagram.com/yourname"
                className="flex-1 rounded-md border bg-background p-2"
              />
            </div>
            <div className="flex gap-2">
              <span className="flex items-center rounded-md border bg-muted px-3 text-sm">
                YouTube
              </span>
              <input
                value={youtubeLink}
                onChange={(e) => setYoutubeLink(e.target.value)}
                placeholder="https://youtube.com/@yourname"
                className="flex-1 rounded-md border bg-background p-2"
              />
            </div>
            <button
              onClick={saveLinks}
              className="rounded-md bg-white px-4 py-2 font-medium text-black"
            >
              Save Links to Profile
            </button>
            {tiktokLink && (
              <div className="mt-2 flex gap-2">
                <a
                  href={tiktokLink}
                  target="_blank"
                  className="rounded-md bg-white px-3 py-1 text-xs font-medium text-black"
                >
                  View TikTok
                </a>
                <span className="text-xs text-muted-foreground truncate">{tiktokLink}</span>
              </div>
            )}
          </div>
        </div>
        <TikTokLinkedAccounts enabled={!!auth.user} />
        {/* DIFFERENT MESSAGE SETTINGS */}
        <div className="mb-4 rounded-2xl border border-white/20 bg-card p-4 text-white shadow-sm">
          <h2 className="font-bold text- mb-1" style={{ color: "white" }}>
            💬 Message Privacy
          </h2>
          <p className="text- mb-4" style={{ color: "#e5e7eb" }}>
            Control who can send you pics and videos
          </p>

          <div
            className="flex justify-between items-center py-3 border-t"
            style={{ borderColor: "rgba(255,255,255,0.2)" }}
          >
            <div className="pr-3">
              <div className="font-medium text-" style={{ color: "white" }}>
                Allow messages from everyone
              </div>
              <div className="text-xs" style={{ color: "#e5e7eb" }}>
                Let anyone send pics &amp; videos in Messages (off = mutual followers only)
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allowMessagesFromEveryone}
              aria-label="Allow messages from everyone"
              onClick={() => {
                const v = !allowMessagesFromEveryone;
                setAllowMessagesFromEveryone(v);
                void syncAllowMessagesFromEveryone(auth.user?.id, v).then((res) => {
                  if (!res.ok) {
                    toast.error(res.error ?? "Couldn't update message privacy setting");
                    return;
                  }
                  toast.success(
                    v
                      ? "Allow messages from everyone: ON"
                      : "Pics & videos restricted to mutual followers",
                  );
                });
              }}
              className="h-7 w-12 shrink-0 rounded-full p-1"
              style={{ backgroundColor: allowMessagesFromEveryone ? "#ffffff" : "#333333" }}
            >
              <div
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: allowMessagesFromEveryone ? "#000000" : "#ffffff",
                  transform: allowMessagesFromEveryone ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
        </div>
        <div className="rounded-lg border bg-card p-6">
          <h2 className="font-semibold">Phone Number</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Add your phone number to your account
          </p>
          <div className="mt-3 flex gap-2">
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+1 (555) 000-0000"
              type="tel"
              className="flex-1 rounded-md border bg-background p-2"
            />
            <button
              onClick={() => void savePhone()}
              className="rounded-md bg-white px-4 py-2 font-medium text-black"
            >
              Save
            </button>
          </div>
          {phone && <p className="mt-2 text-xs text-muted-foreground">Saved: {phone}</p>}
          <p className="mt-3 text-xs text-muted-foreground">
            {(() => {
              const fb = getFirebaseConfigSummary();
              return fb.configured
                ? `SMS sign-in connected via Firebase (${fb.projectId}) — free 10 texts/day.`
                : "SMS sign-in uses free Firebase Phone Auth (10 texts/day). Set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, and VITE_FIREBASE_PROJECT_ID in environment variables.";
            })()}
          </p>
        </div>
        <div className="rounded-lg border bg-card p-6">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">Offline Mode</h2>
            <span className="rounded-full border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {offlineUnlocked
                ? "Unlocked"
                : `${offlinePlan().label} (${offlinePlan().requiredFollowers} followers)`}
            </span>
          </div>

          <p className="mt-1 text-sm text-muted-foreground">
            Automatically download videos you liked or saved and watch them without a connection.
          </p>

          {offlineUnlocked ? (
            <>
              <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3">
                <div className="min-w-0">
                  <div className="font-medium">Offline Mode</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {offlineMode
                      ? "ON — liked and saved videos download automatically."
                      : "OFF — turn on to download liked and saved videos."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={toggleOffline}
                  aria-pressed={offlineMode}
                  aria-label="Toggle Offline Mode"
                  className="h-7 w-12 shrink-0 rounded-full p-1 transition"
                  style={{ backgroundColor: offlineMode ? "#ffffff" : "#333333" }}
                >
                  <div
                    className="h-5 w-5 rounded-full transition"
                    style={{
                      backgroundColor: offlineMode ? "#000000" : "#ffffff",
                      transform: offlineMode ? "translateX(20px)" : "translateX(0)",
                    }}
                  />
                </button>
              </div>

              {syncingOffline && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {offlineSyncProgress
                    ? `Downloading ${offlineSyncProgress.current} of ${offlineSyncProgress.total}: ${offlineSyncProgress.title}`
                    : "Checking your liked and saved videos…"}
                </p>
              )}

              <div className="mt-3 rounded-xl border bg-secondary/50 px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13px] font-semibold">
                    Offline storage: {formatStorage(offlineUsage?.used ?? 0)} /{" "}
                    {formatStorage(MAX_OFFLINE_BYTES)}
                  </p>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {Number.isFinite(offlineUsage?.videoLimit ?? MAX_OFFLINE_VIDEOS)
                      ? `${offlineUsage?.count ?? 0} of ${offlineUsage?.videoLimit ?? MAX_OFFLINE_VIDEOS} videos`
                      : `${offlineUsage?.count ?? 0} videos · no count limit`}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-background">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        ((offlineUsage?.used ?? 0) / MAX_OFFLINE_BYTES) * 100,
                      )}%`,
                    }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void clearDownloads()}
                    disabled={clearingDownloads || (offlineUsage?.count ?? 0) === 0}
                    className="rounded-md border border-destructive/40 px-3 py-1.5 text-[13px] font-semibold text-destructive transition disabled:opacity-50"
                  >
                    {clearingDownloads ? "Clearing…" : "Clear Downloads"}
                  </button>
                  <button
                    type="button"
                    onClick={() => (window.location.href = "/offline")}
                    className="rounded-md bg-white px-3 py-1.5 text-[13px] font-medium text-black"
                  >
                    View Offline Videos →
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="mt-3 flex items-start gap-3 rounded-xl border bg-secondary/50 p-3">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    Offline Mode requires {offlinePlan().label} ({offlinePlan().requiredFollowers}{" "}
                    followers)
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Offline Mode is free with Plus (100 followers), Pro (200 followers), and VIP
                    (300 followers). Nothing is downloaded until unlocked.
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowOfflinePaywall(true)}
                  className="rounded-md bg-white px-4 py-2 font-medium text-black"
                >
                  Turn on Offline Mode
                </button>
                <button
                  type="button"
                  onClick={() => setShowSubscriptions(true)}
                  className="rounded-md bg-white px-4 py-2 font-medium text-black"
                >
                  Unlock {offlinePlan().label} — Free ({offlinePlan().requiredFollowers} followers)
                </button>
              </div>
            </>
          )}
        </div>
        {/* Music — Background Play */}
        <div className="rounded-lg border bg-card p-6">
          <div className="flex items-center gap-2">
            <Music className="h-4 w-4 text-muted-foreground" />
            <h2 className="font-semibold">Music</h2>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-medium">
                Background Play
                {backgroundUnlocked ? (
                  <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
                    VIP
                  </span>
                ) : (
                  <Lock className="h-3 w-3 text-muted-foreground" aria-label="VIP required" />
                )}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{BACKGROUND_PLAY_HELP}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!backgroundUnlocked) {
                  toast.error(`Background play is a ${backgroundPlayPlan().label} perk.`, {
                    action: { label: "Upgrade", onClick: () => setShowSubscriptions(true) },
                  });
                  return;
                }
                const next = !backgroundPlay;
                setBackgroundPlayEnabled(next);
                toast.success(next ? "Background Play ON" : "Background Play OFF");
              }}
              aria-pressed={backgroundPlay}
              aria-label="Toggle Background Play"
              className="h-7 w-12 shrink-0 rounded-full p-1 transition"
              style={{ backgroundColor: backgroundPlay ? "#ffffff" : "#333333" }}
            >
              <div
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: backgroundPlay ? "#000000" : "#ffffff",
                  transform: backgroundPlay ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
          {!backgroundUnlocked && (
            <button
              type="button"
              onClick={() => setShowSubscriptions(true)}
              className="mt-3 w-full rounded-md bg-white px-4 py-2 text-sm font-bold text-black"
            >
              Unlock Background Play with {backgroundPlayPlan().label} — Free (
              {backgroundPlayPlan().requiredFollowers} followers)
            </button>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {mediaSessionReady
              ? "Lock-screen and notification controls are enabled — play, pause, next and previous work with the screen off."
              : "This browser doesn't support lock-screen controls, but audio still keeps playing in the background."}
          </p>
          <p className="mt-1 text-xs text-amber-500/90">
            YouTube songs pause in the background — YouTube blocks it. Your own MP3s, royalty-free
            songs and downloaded songs play in the background.
          </p>
        </div>
        {/* Auto-play next video */}
        <div className="rounded-2xl border border-white/20 bg-card p-4 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-semibold text-white">Auto-play next video</h2>
              <p className="mt-1 text-xs text-white/70">
                When a video finishes, scroll to the next one automatically instead of replaying it.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoNext}
              aria-label="Auto-play next video"
              onClick={() => {
                const next = !autoNext;
                setAutoNextEnabled(next);
                toast.success(next ? "Auto-play next video ON" : "Auto-play next video OFF");
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition"
              style={{ backgroundColor: autoNext ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: autoNext ? "#000000" : "#ffffff",
                  transform: autoNext ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
        </div>
        {/* Low Data Mode */}
        <div className="rounded-2xl border border-white/20 bg-card p-4 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-semibold text-white">Low Data Mode</h2>
              <p className="mt-1 text-xs text-white/70">
                For slow Wi-Fi or low phones: starts videos in lower quality (360p), turns off
                auto-play, loads smaller images, and skips background preloading.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={lowDataMode}
              aria-label="Low Data Mode"
              onClick={() => {
                const next = !lowDataMode;
                setLowDataMode(next);
                toast.success(next ? "Low Data Mode ON" : "Low Data Mode OFF");
              }}
              className="flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition"
              style={{ backgroundColor: lowDataMode ? "#ffffff" : "#333333" }}
            >
              <span
                className="h-5 w-5 rounded-full transition"
                style={{
                  backgroundColor: lowDataMode ? "#000000" : "#ffffff",
                  transform: lowDataMode ? "translateX(20px)" : "translateX(0)",
                }}
              />
            </button>
          </div>
        </div>

        {/* Video quality */}
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">Video Quality</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Auto adjusts based on your connection — like TikTok.
          </p>
          <div className="mt-3 space-y-1.5">
            {QUALITY_OPTIONS.map((option) => {
              const active = videoQuality === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setVideoQuality(option.id);
                    toast.success(`Video quality set to ${option.label}`);
                  }}
                  aria-pressed={active}
                  className={`flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-white transition ${
                    active ? "border-white bg-white/15" : "border-white/20 bg-white/5"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-white">
                      {option.label}
                      {option.id === "auto" ? " (recommended)" : ""}
                    </span>
                    {option.hint && (
                      <span className="block text-xs text-white/75">{option.hint}</span>
                    )}
                  </span>
                  {active && <span className="shrink-0 text-white">✓</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Coolerup Kids & Parent Controls */}
        <div className="rounded-2xl border border-sky-500/40 bg-card p-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" />
            <h2 className="font-semibold text-white">Coolerup Kids &amp; Parent Controls</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage age groups, screen time limits, blocked creators, Kids watch history, or launch
            Coolerup Kids with your 4-digit Parent PIN.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Link
              to="/parents"
              className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/15"
            >
              Open Parent Dashboard
            </Link>
            <button
              type="button"
              onClick={() => setKidsPinOpen(true)}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-sky-300"
            >
              <Sparkles className="h-4 w-4" />
              Enter Coolerup Kids
            </button>
          </div>
        </div>

        {/* Appearance */}
        <div className="rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">Appearance</h2>
          <p className="mt-1 text-sm text-muted-foreground">Choose an app theme.</p>
          <div className="mt-3">
            <ThemePicker theme={theme} changeTheme={changeTheme} />
          </div>
        </div>

        <Suspense fallback={<PanelSkeleton />}>
          <MoreSettings />
        </Suspense>

        {auth.user && <EditProfileDialog open={editing} onOpenChange={setEditing} />}
        <KidsPinModal
          open={kidsPinOpen}
          onOpenChange={setKidsPinOpen}
          mode="enter"
          userId={auth.user?.id}
          onSuccess={() => {
            setKidsPinOpen(false);
            toast.success("Entered Coolerup Kids");
          }}
        />
        <OfflinePaywallDialog
          open={showOfflinePaywall}
          onClose={() => setShowOfflinePaywall(false)}
        />
      </div>
    </div>
  );
}
