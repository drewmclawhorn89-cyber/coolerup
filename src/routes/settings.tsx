import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  Check,
  ChevronRight,
  Copy,
  CreditCard,
  Gem,
  Lock,
  LogOut,
  Music,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { KidsPinModal } from "@/components/KidsPinModal";
import {
  EditProfileDialog,
  extractProfileWebsites,
  fallbackWebsiteLabel,
  mergeProfileLinks,
  normalizeLink,
  type ProfileWebsiteInput,
} from "@/components/EditProfileDialog";
import { refreshProfile, useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { safeCopyText } from "@/lib/browserSafe";
import { profileShareUrl } from "@/lib/siteIdentity";
import { readBool, readPref } from "@/lib/prefs";
import { useCustomizationActions, writeAppCustomization } from "@/lib/appCustomization";
import { THEME_CHANGED_EVENT, saveAccountTheme } from "@/lib/themeAccount";
import { SHOW_MATURE_PREF, setShowMatureVideos } from "@/lib/matureVideos";
import { AgeVerificationDialog } from "@/components/AgeVerificationDialog";
import { useAgeVerification } from "@/lib/ageVerification";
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
import { useQualityEntitlement, type Plan } from "@/lib/subscriptions";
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
import {
  CAPTURE_RESOLUTION_OPTIONS,
  QUALITY_OPTIONS,
  useCaptureResolution,
  useVideoQuality,
} from "@/lib/videoQuality";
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

const PaymentSheet = lazy(() =>
  import("@/components/PaymentSheet").then((m) => ({ default: m.PaymentSheet })),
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
  const { resolution: captureResolution, setResolution: setCaptureResolution } =
    useCaptureResolution();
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
  const qualityEntitlement = useQualityEntitlement(auth.handle);
  const [upgradeQualityPlan, setUpgradeQualityPlan] = useState<Plan | null>(null);
  const trial = useTrial(auth.handle);
  const offlineUnlocked = useOfflineUnlocked(auth.handle);
  const offlineMode = useOfflineMode();
  const [editing, setEditing] = useState(false);
  const [kidsPinOpen, setKidsPinOpen] = useState(false);
  const { custom, update: updateCustom } = useCustomizationActions();
  const [section, setSection] = useState<
    "all" | "account" | "privacy" | "playback" | "notifications" | "appearance"
  >("all");
  const showSection = (target: typeof section) => section === "all" || section === target;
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
  const [copiedProfileLink, setCopiedProfileLink] = useState(false);
  const copyProfileLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coolerupProfileUrl = auth.handle ? profileShareUrl(auth.handle) : "";

  useEffect(() => {
    return () => {
      if (copyProfileLinkTimerRef.current) clearTimeout(copyProfileLinkTimerRef.current);
    };
  }, []);

  const copyCoolerupProfileLink = async () => {
    if (!coolerupProfileUrl) return;
    const ok = await safeCopyText(coolerupProfileUrl);
    if (!ok) {
      toast.error("Couldn't copy your profile link");
      return;
    }
    setCopiedProfileLink(true);
    if (copyProfileLinkTimerRef.current) clearTimeout(copyProfileLinkTimerRef.current);
    copyProfileLinkTimerRef.current = setTimeout(() => setCopiedProfileLink(false), 2000);
    toast.success("Coolerup link copied! Paste it on Facebook or anywhere.");
  };

  const [savingLinks, setSavingLinks] = useState(false);
  const saveLinks = async () => {
    const existingRawLinks = auth.profile?.links as Record<string, unknown> | null | undefined;
    const merged = mergeProfileLinks(
      existingRawLinks,
      {
        tiktok: tiktokLink,
        instagram: instagramLink,
        youtube: youtubeLink,
        snapchat: snapchatLink,
        facebook: facebookLink,
      },
      websiteEntries,
    );
    if ("error" in merged) {
      toast.error(merged.error);
      return;
    }
    const nextTiktok = typeof merged.links["tiktok"] === "string" ? merged.links["tiktok"] : "";
    const nextInstagram =
      typeof merged.links["instagram"] === "string" ? merged.links["instagram"] : "";
    const nextYoutube = typeof merged.links["youtube"] === "string" ? merged.links["youtube"] : "";
    const nextSnapchat =
      typeof merged.links["snapchat"] === "string" ? merged.links["snapchat"] : "";
    const nextFacebook =
      typeof merged.links["facebook"] === "string" ? merged.links["facebook"] : "";
    const nextWebsites = extractProfileWebsites(merged.links);

    setSavingLinks(true);
    try {
      if (auth.user) {
        const { error } = await supabase
          .from("profiles")
          .update({ links: merged.links as never })
          .eq("id", auth.user.id);
        if (error) {
          toast.error("Couldn't save links to your profile");
          return;
        }
        refreshProfile();
      }
      setTiktokLink(nextTiktok);
      setInstagramLink(nextInstagram);
      setYoutubeLink(nextYoutube);
      setSnapchatLink(nextSnapchat);
      setFacebookLink(nextFacebook);
      setWebsiteEntries(nextWebsites.length > 0 ? nextWebsites : [{ url: "", label: "" }]);
      try {
        localStorage.setItem("settings:tiktok", nextTiktok);
        localStorage.setItem("settings:instagram", nextInstagram);
        localStorage.setItem("settings:youtube", nextYoutube);
        localStorage.setItem("settings:snapchat", nextSnapchat);
        localStorage.setItem("settings:facebook", nextFacebook);
        localStorage.setItem("settings:websites", JSON.stringify(nextWebsites));
      } catch {
        /* private mode / quota - profile save already succeeded */
      }
      toast.success("Links saved to profile");
    } finally {
      setSavingLinks(false);
    }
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
  const [snapchatLink, setSnapchatLink] = useState("");
  const [facebookLink, setFacebookLink] = useState("");
  const [websiteEntries, setWebsiteEntries] = useState<ProfileWebsiteInput[]>([
    { url: "", label: "" },
  ]);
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
      const profileLinks = auth.profile?.links as Record<string, unknown> | null | undefined;
      const pickLink = (key: string, storageKey: string) => {
        const fromProfile =
          typeof profileLinks?.[key] === "string" ? (profileLinks[key] as string) : "";
        return fromProfile || localStorage.getItem(storageKey) || "";
      };
      setTiktokLink(pickLink("tiktok", "settings:tiktok"));
      setInstagramLink(pickLink("instagram", "settings:instagram"));
      setYoutubeLink(pickLink("youtube", "settings:youtube"));
      setSnapchatLink(pickLink("snapchat", "settings:snapchat"));
      setFacebookLink(pickLink("facebook", "settings:facebook"));
      let nextSites = extractProfileWebsites(profileLinks);
      if (nextSites.length === 0) {
        const storedSitesRaw = localStorage.getItem("settings:websites");
        if (storedSitesRaw) {
          try {
            const parsed = JSON.parse(storedSitesRaw) as unknown;
            if (Array.isArray(parsed)) {
              nextSites = parsed
                .filter((x): x is { url: string; label?: string } =>
                  Boolean(
                    x &&
                    typeof x === "object" &&
                    typeof (x as Record<string, unknown>)["url"] === "string",
                  ),
                )
                .map((x) => ({
                  url: x.url.trim(),
                  label: typeof x.label === "string" ? x.label.trim() : "",
                }))
                .filter((x) => x.url.length > 0);
            }
          } catch {
            /* ignore malformed local cache */
          }
        }
      }
      setWebsiteEntries(nextSites.length > 0 ? nextSites : [{ url: "", label: "" }]);
    } catch {
      /* private mode / disabled storage - fall back to the defaults above */
    }
  }, [auth.ready, auth.handle, auth.user?.phone, auth.profile?.links]);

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
    pushDiagnostics()
      .then((d) => {
        if (!cancelled) setDeviceHint(d.hint);
      })
      .catch(() => undefined);
    pushStatus()
      .then((s) => {
        if (!cancelled) setPushState(s);
      })
      .catch(() => {
        if (!cancelled) setPushState({ configured: false, devices: 0, source: "none" });
      });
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
    if (!auth.user) {
      toast.error("Sign in to turn notifications on or off");
      void auth.signIn();
      return;
    }
    setNotificationsEnabled(v);
    try {
      localStorage.setItem("settings:notifications", v ? "true" : "false");
    } catch {
      /* private mode / quota - the in-memory toggle still applies */
    }

    if (v) {
      if (pushPermission() === "unsupported" || !pushConfigured()) {
        toast.success("Notifications enabled");
        announcePushPref(true);
        return;
      }
      const ok = await ensurePushSubscription();
      if (pushPermission() === "denied") {
        toast.error("Notifications are blocked in your browser settings");
      } else if (ok) {
        toast.success("Notifications enabled — you'll get alerts even when the app is closed");
        pushStatus()
          .then(setPushState)
          .catch(() => undefined);
      } else {
        toast.success("Notifications enabled");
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
    writeAppCustomization({
      customBgColor: "",
      customSurfaceColor: "",
      customAccentColor: "",
      customTextColor: "",
    });
    void saveAccountTheme(auth.user?.id, t);
    toast.success(`Theme: ${t}`);
  };
  if (auth.ready && !auth.user) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center">
        <p className="font-display text-2xl">Settings</p>
        <p className="max-w-sm text-muted-foreground">
          Sign in to manage your profile, username, notifications, and account preferences.
        </p>
        <Button onClick={auth.signIn}>Sign in</Button>
        <Link
          to="/customize"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
        >
          <SlidersHorizontal className="h-4 w-4 text-rose-400" />
          Customize Tabs &amp; App Layout
        </Link>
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
              onSignIn={auth.signIn}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  const renderSwitch = (
    checked: boolean,
    onToggle: () => void,
    label: string,
    opts?: { disabled?: boolean; usePressed?: boolean },
  ) => (
    <button
      type="button"
      role={opts?.usePressed ? undefined : "switch"}
      aria-checked={opts?.usePressed ? undefined : checked}
      aria-pressed={opts?.usePressed ? checked : undefined}
      aria-label={label}
      disabled={opts?.disabled}
      onClick={onToggle}
      className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors disabled:opacity-60 ${
        checked ? "bg-white" : "bg-white/20"
      }`}
    >
      <span
        className={`h-5 w-5 rounded-full transition-transform ${
          checked ? "translate-x-5 bg-black" : "translate-x-0 bg-white"
        }`}
      />
    </button>
  );

  const sectionTabs: Array<{ id: typeof section; label: string }> = [
    { id: "all", label: "All" },
    { id: "account", label: "Account" },
    { id: "privacy", label: "Privacy" },
    { id: "playback", label: "Playback" },
    { id: "notifications", label: "Notifications" },
    { id: "appearance", label: "Appearance" },
  ];

  const cardClass = "rounded-2xl border border-white/10 bg-white/[0.03] p-5";
  const rowCardClass =
    "flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3";
  const inputClass =
    "min-w-0 flex-1 rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-sm text-white placeholder:text-white/40 focus:border-white/40 focus:outline-none";

  return (
    <div className="min-h-dvh w-full bg-background pb-[calc(3rem+env(safe-area-inset-bottom))] text-white">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto max-w-2xl px-4">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/"
              aria-label="Back to home"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <h1 className="font-display text-xl tracking-tight text-white">Settings</h1>
          </div>

          <div
            role="tablist"
            aria-label="Settings sections"
            className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-3 no-scrollbar"
          >
            {sectionTabs.map((tab) => {
              const active = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSection(tab.id)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? "bg-white text-black"
                      : "bg-white/[0.06] text-white/70 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-6 px-4 py-6">
        {showSection("account") && (
          <section aria-label="Account" className="space-y-4">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-white/50">
              Account
            </h2>

            <DownloadApp />

            <div className={cardClass}>
              <div className="flex items-center gap-4">
                {avatarThumb ? (
                  <img
                    src={avatarThumb}
                    alt={auth.name ?? "Profile avatar"}
                    loading="lazy"
                    decoding="async"
                    className="h-14 w-14 rounded-full object-cover ring-1 ring-white/15"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary font-display text-xl uppercase text-primary-foreground">
                    {auth.name?.[0] ?? "U"}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-bold text-white">
                    {auth.name ?? "Your profile"}
                  </p>
                  <p className="text-sm text-white/60">@{auth.handle ?? "your-handle"}</p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Button
                  variant="outline"
                  className="w-full justify-center rounded-xl border-white/15 bg-white/[0.04] hover:bg-white/10"
                  onClick={() => setEditing(true)}
                >
                  <Pencil className="mr-2 h-4 w-4" />
                  Edit profile
                </Button>

                {auth.handle && (
                  <Link
                    to="/u/$username"
                    params={{ username: auth.handle }}
                    className="flex h-9 w-full items-center justify-center rounded-xl bg-white px-4 text-sm font-semibold text-black transition hover:bg-white/90"
                  >
                    <UserRound className="mr-2 h-4 w-4" />
                    View profile
                  </Link>
                )}

                <Button
                  variant="outline"
                  className="w-full justify-center rounded-xl border-white/15 bg-white/[0.04] hover:bg-white/10"
                  onClick={auth.signOut}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Sign out
                </Button>
              </div>
              {coolerupProfileUrl && (
                <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white/75">Your Coolerup link</span>
                    <button
                      type="button"
                      onClick={() => void copyCoolerupProfileLink()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1 text-xs font-semibold text-black transition hover:bg-white/90"
                    >
                      {copiedProfileLink ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Copy link
                        </>
                      )}
                    </button>
                  </div>
                  <p className="mt-1.5 truncate text-xs text-white/60">{coolerupProfileUrl}</p>
                </div>
              )}
            </div>

            <SwitchAccount />
            <LoginMethods />
            <AccountVerification />

            {/* Username editor */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Username</h3>
              <p className="mt-1 text-sm text-white/60">
                Your handle is how others find you. It must be unique.
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  value={newHandle}
                  onChange={(e) => setNewHandle(e.target.value)}
                  className={inputClass}
                />
                <Button onClick={saveHandle} disabled={updatingHandle} className="rounded-xl">
                  {updatingHandle ? "Saving..." : "Save"}
                </Button>
              </div>
            </div>

            {/* Phone Number */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Phone Number</h3>
              <p className="mt-1 text-sm text-white/60">Add your phone number to your account</p>
              <div className="mt-3 flex gap-2">
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  type="tel"
                  className={inputClass}
                />
                <button
                  onClick={() => void savePhone()}
                  className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90"
                >
                  Save
                </button>
              </div>
              {phone && <p className="mt-2 text-xs text-white/60">Saved: {phone}</p>}
              <p className="mt-2.5 text-xs text-white/50">
                Save your mobile number with country code (e.g. +1 555 000 0000) for SMS
                verification.
              </p>
            </div>

            {/* Social Links */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Social Links</h3>
              <p className="mt-1 text-sm text-white/60">Add links to display on your profile.</p>
              {coolerupProfileUrl && (
                <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                  <label className="mb-1.5 block text-xs font-medium text-white/80">
                    Share your Coolerup profile (for Facebook, Instagram, Snapchat & more)
                  </label>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={coolerupProfileUrl}
                      onClick={(e) => e.currentTarget.select()}
                      aria-label="Your Coolerup profile URL"
                      className={inputClass}
                    />
                    <button
                      type="button"
                      onClick={() => void copyCoolerupProfileLink()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90"
                    >
                      {copiedProfileLink ? (
                        <>
                          <Check className="h-4 w-4 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
              <div className="mt-3 space-y-2.5">
                <div className="flex gap-2">
                  <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                    TikTok
                  </span>
                  <input
                    value={tiktokLink}
                    onChange={(e) => setTiktokLink(e.target.value)}
                    placeholder="https://tiktok.com/@yourname"
                    className={inputClass}
                  />
                </div>
                <div className="flex gap-2">
                  <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                    IG
                  </span>
                  <input
                    value={instagramLink}
                    onChange={(e) => setInstagramLink(e.target.value)}
                    placeholder="https://instagram.com/yourname"
                    className={inputClass}
                  />
                </div>
                <div className="flex gap-2">
                  <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                    YouTube
                  </span>
                  <input
                    value={youtubeLink}
                    onChange={(e) => setYoutubeLink(e.target.value)}
                    placeholder="https://youtube.com/@yourname"
                    className={inputClass}
                  />
                </div>
                <div className="flex gap-2">
                  <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                    Snapchat
                  </span>
                  <input
                    value={snapchatLink}
                    onChange={(e) => setSnapchatLink(e.target.value)}
                    placeholder="https://snapchat.com/add/yourname"
                    inputMode="url"
                    maxLength={200}
                    className={inputClass}
                  />
                </div>
                <div className="flex gap-2">
                  <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                    Facebook
                  </span>
                  <input
                    value={facebookLink}
                    onChange={(e) => setFacebookLink(e.target.value)}
                    placeholder="https://facebook.com/yourname"
                    inputMode="url"
                    maxLength={200}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white/75">Websites</span>
                    <button
                      type="button"
                      onClick={() => setWebsiteEntries((prev) => [...prev, { url: "", label: "" }])}
                      className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/10"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add a website
                    </button>
                  </div>
                  {websiteEntries.map((entry, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-2.5"
                    >
                      <div className="flex gap-2">
                        <span className="flex w-20 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-xs font-medium text-white/80">
                          {idx === 0 ? "Website" : `Site ${idx + 1}`}
                        </span>
                        <input
                          value={entry.url}
                          onChange={(e) =>
                            setWebsiteEntries((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, url: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="https://yoursite.com"
                          inputMode="url"
                          maxLength={200}
                          aria-label={idx === 0 ? "Website URL" : `Website ${idx + 1} URL`}
                          className={inputClass}
                        />
                        {(websiteEntries.length > 1 || entry.url || entry.label) && (
                          <button
                            type="button"
                            onClick={() =>
                              setWebsiteEntries((prev) =>
                                prev.length <= 1
                                  ? [{ url: "", label: "" }]
                                  : prev.filter((_, i) => i !== idx),
                              )
                            }
                            aria-label={`Remove website ${idx + 1}`}
                            className="flex shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-white/60 transition hover:bg-white/10 hover:text-white"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <input
                        value={entry.label}
                        onChange={(e) =>
                          setWebsiteEntries((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value.slice(0, 40) } : item,
                            ),
                          )
                        }
                        placeholder="Label (optional, e.g. My Shop)"
                        maxLength={40}
                        aria-label={idx === 0 ? "Website label" : `Website ${idx + 1} label`}
                        className={inputClass}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void saveLinks()}
                    disabled={savingLinks}
                    className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90 disabled:opacity-60"
                  >
                    {savingLinks ? "Saving..." : "Save Links to Profile"}
                  </button>
                  {normalizeLink(tiktokLink) && (
                    <a
                      href={normalizeLink(tiktokLink)!}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
                    >
                      View TikTok
                    </a>
                  )}
                  {normalizeLink(snapchatLink) && (
                    <a
                      href={normalizeLink(snapchatLink)!}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
                    >
                      View Snapchat
                    </a>
                  )}
                  {normalizeLink(facebookLink) && (
                    <a
                      href={normalizeLink(facebookLink)!}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
                    >
                      View Facebook
                    </a>
                  )}
                  {websiteEntries.map((entry, idx) => {
                    const href = normalizeLink(entry.url);
                    if (!href) return null;
                    const label =
                      entry.label.trim() || (idx === 0 ? "Website" : fallbackWebsiteLabel(href));
                    return (
                      <a
                        key={`${href}-${idx}`}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
                      >
                        View {label}
                      </a>
                    );
                  })}
                </div>
              </div>
            </div>

            <TikTokLinkedAccounts enabled={!!auth.user} />

            {/* Subscriptions & Earnings */}
            <CreatorSubscriptionSettings />

            {auth.isAdmin && (
              <Link
                to="/beta"
                className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 text-sm font-semibold text-white transition hover:bg-white/[0.06]"
              >
                <span>Beta — private test area</span>
                <ChevronRight className="h-4 w-4 text-white/50" />
              </Link>
            )}

            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Earnings</h3>
              <p className="mt-1 text-sm text-white/60">
                Your diamonds, creator-fund earnings, gifts and cashouts.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Link
                  to="/wallet"
                  className="flex items-center justify-between rounded-xl bg-white px-4 py-3 text-sm font-semibold text-black transition hover:bg-white/90"
                >
                  <span className="flex items-center gap-2">
                    <Gem className="h-4 w-4" /> Balance &amp; cash out
                  </span>
                  <ChevronRight className="h-4 w-4 text-black/60" />
                </Link>
                <Link
                  to="/creator"
                  className="flex items-center justify-between rounded-xl border border-white/15 bg-white/[0.06] px-4 py-3 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  <span className="flex items-center gap-2">
                    <Banknote className="h-4 w-4" /> Creator dashboard
                  </span>
                  <ChevronRight className="h-4 w-4 text-white/50" />
                </Link>
              </div>
            </div>

            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Subscriptions</h3>
              <p className="mt-1 text-sm text-white/60">
                Compare Plus, Pro, and VIP subscriptions. Pro includes 4K; VIP includes 4K and 8K.
              </p>
              <div className="mt-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowSubscriptions(true)}
                  className="flex w-full items-center justify-between rounded-xl border border-white/15 bg-white/[0.06] px-4 py-3 text-left text-sm font-medium text-white transition hover:bg-white/10"
                >
                  <span className="flex items-center gap-2.5">
                    <CreditCard className="h-4 w-4 text-white/80" />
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
                  <ChevronRight className="h-4 w-4 text-white/50" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleRestoreSubscription()}
                  disabled={restoringSubscription}
                  className="flex w-full items-center justify-between rounded-xl border border-white/15 bg-white/[0.06] px-4 py-3 text-left text-sm font-medium text-white transition hover:bg-white/10 disabled:opacity-60"
                >
                  <span className="flex items-center gap-2.5">
                    <RefreshCw
                      className={`h-4 w-4 text-white/80 ${restoringSubscription ? "animate-spin" : ""}`}
                    />
                    {restoringSubscription ? "Restoring\u2026" : "Restore Subscription"}
                  </span>
                  <span className="text-xs text-white/50">From your account</span>
                </button>
              </div>
              <p className="mt-2.5 text-xs text-white/50">
                Your plan is saved to your account. Tap Restore Subscription if you don&apos;t see
                it after signing in on another device.
              </p>
            </div>
          </section>
        )}

        {showSection("privacy") && (
          <section aria-label="Privacy and safety" className="space-y-4">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-white/50">
              Privacy &amp; Safety
            </h2>

            <ProfileVisibilitySettings />

            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Privacy &amp; Verification</h3>
              <div className="mt-3 space-y-2.5">
                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Private Account</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      Only people you approve can follow you and see your videos.
                    </p>
                  </div>
                  {renderSwitch(
                    privateAccount,
                    () => {
                      if (!auth.user?.id) {
                        toast.error("Sign in to change Private Account");
                        return;
                      }
                      const next = !privateAccount;
                      setPrivateAccount(next);
                      setSavingPrivateAccount(true);
                      void savePrivateAccountSetting(auth.user.id, next, auth.handle).then(
                        (res) => {
                          setSavingPrivateAccount(false);
                          if (!res.ok) {
                            setPrivateAccount(!next);
                            toast.error(res.error ?? "Couldn't update Private Account");
                            return;
                          }
                          void refreshProfile();
                          toast.success(next ? "Private Account ON" : "Private Account OFF");
                        },
                      );
                    },
                    "Private Account",
                    { disabled: savingPrivateAccount },
                  )}
                </div>

                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Allow messages from everyone</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      Let anyone send DMs, pics, and videos (off restricts non-followers when
                      private).
                    </p>
                  </div>
                  {renderSwitch(
                    allowMessagesFromEveryone,
                    () => {
                      const next = !allowMessagesFromEveryone;
                      setAllowMessagesFromEveryone(next);
                      void syncAllowMessagesFromEveryone(auth.user?.id, next).then((res) => {
                        if (!res.ok) {
                          toast.error(res.error ?? "Couldn't update message privacy setting");
                          return;
                        }
                        toast.success(
                          next
                            ? "Allow messages from everyone: ON"
                            : "Pics & videos restricted to mutual followers",
                        );
                      });
                    },
                    "Allow messages from everyone",
                  )}
                </div>

                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Show when I&apos;m online</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      When off, others can&apos;t see when you&apos;re online, and you won&apos;t
                      see theirs.
                    </p>
                  </div>
                  {renderSwitch(
                    showOnline,
                    () => {
                      const next = !showOnline;
                      setShowOnline(next);
                      toast.success(next ? "Online status ON" : "Online status OFF");
                    },
                    "Show when I'm online",
                  )}
                </div>

                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Show 18+ Videos</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      When off, all 18+ mature videos are hidden from your feed.
                    </p>
                  </div>
                  {renderSwitch(
                    showMature,
                    () => {
                      const next = !showMature;
                      setShowMature(next);
                      setShowMatureVideos(next);
                      toast.success(next ? "18+ videos shown" : "18+ videos hidden");
                    },
                    "Show 18+ Videos",
                  )}
                </div>

                {(accountIdRequired || accountStatus !== "none") && (
                  <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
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
                                  : "Accounts must upload a government ID and a selfie to open the app."}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          accountStatus === "approved"
                            ? "bg-emerald-500 text-white"
                            : accountStatus === "pending"
                              ? "bg-amber-400 text-black"
                              : accountStatus === "rejected"
                                ? "bg-rose-500 text-white"
                                : "bg-white/15 text-white"
                        }`}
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

                <div className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white">
                        Verify your ID for 18+ videos
                      </p>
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
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        ageStatus === "approved"
                          ? "bg-emerald-500 text-white"
                          : ageStatus === "pending"
                            ? "bg-amber-400 text-black"
                            : ageStatus === "rejected"
                              ? "bg-rose-500 text-white"
                              : "bg-white/15 text-white"
                      }`}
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
                    className={`mt-3 w-full rounded-xl px-4 py-2 text-sm font-semibold transition ${
                      ageStatus === "approved"
                        ? "bg-white text-black hover:bg-white/90"
                        : "bg-primary text-white hover:bg-primary/90"
                    }`}
                  >
                    {ageStatus === "approved"
                      ? "View verification"
                      : ageStatus === "pending"
                        ? "View review status"
                        : "Verify my ID"}
                  </button>
                </div>
              </div>

              <AgeVerificationDialog open={ageDialogOpen} onOpenChange={setAgeDialogOpen} />

              <div className="mt-5 border-t border-white/10 pt-4">
                <p className="text-sm font-medium text-white">Blocked users</p>
                <div className="mt-2.5 flex gap-2">
                  <input
                    value={blockTarget}
                    onChange={(e) => setBlockTarget(e.target.value)}
                    placeholder="@username to block"
                    className={inputClass}
                  />
                  <Button
                    onClick={() => doBlock(blockTarget)}
                    disabled={blocking}
                    className="rounded-xl"
                  >
                    {blocking ? "Blocking..." : "Block"}
                  </Button>
                </div>
                <div className="mt-3 space-y-2">
                  {blocked.length === 0 ? (
                    <p className="text-xs text-white/50">No blocked users</p>
                  ) : (
                    blocked.map((b) => (
                      <div
                        key={b}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-white"
                      >
                        <span className="text-sm">@{b}</span>
                        <button
                          onClick={() => doUnblock(b)}
                          className="text-xs font-semibold text-white/80 hover:text-white"
                        >
                          Unblock
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {showSection("notifications") && (
          <section aria-label="Notifications" className="space-y-4">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-white/50">
              Notifications
            </h2>

            <div className={cardClass}>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-white/80" />
                <h3 className="text-base font-semibold text-white">Push Alerts</h3>
              </div>
              <p className="mt-1 text-sm text-white/60">Turn all notifications on or off.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => void toggleNotifications(true)}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                    notificationsEnabled
                      ? "bg-white text-black"
                      : "border border-white/15 bg-white/[0.06] text-white hover:bg-white/10"
                  }`}
                >
                  Enable
                </button>
                <button
                  onClick={() => void toggleNotifications(false)}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                    !notificationsEnabled
                      ? "bg-white text-black"
                      : "border border-white/15 bg-white/[0.06] text-white hover:bg-white/10"
                  }`}
                >
                  Disable
                </button>
                <button
                  onClick={runPushTest}
                  disabled={testingPush}
                  className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-medium text-white transition hover:bg-white/10 disabled:opacity-50"
                >
                  {testingPush ? "Sending…" : "Send test"}
                </button>
              </div>
              {pushState && (
                <p className="mt-3 text-xs text-white/60">
                  {!pushState.configured
                    ? "Out-of-app push is not configured on the server (missing VAPID keys)."
                    : pushState.devices > 0
                      ? `Out-of-app push ready — ${pushState.devices} device${pushState.devices === 1 ? "" : "s"} registered (keys from ${pushState.source ?? "unknown"}).`
                      : "Push is configured, but this device isn't registered yet. Tap Enable."}
                </p>
              )}
              {deviceHint && <p className="mt-1 text-xs text-amber-400">{deviceHint}</p>}
              {lastTest && (
                <p className="mt-1 break-words font-mono text-[11px] text-white/50">{lastTest}</p>
              )}
            </div>
          </section>
        )}

        {showSection("playback") && (
          <section aria-label="Playback and media" className="space-y-4">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-white/50">
              Playback &amp; Media
            </h2>

            {/* Offline Mode */}
            <div className={cardClass}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">Offline Mode</h3>
                <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/75">
                  {offlineUnlocked ? "Unlocked" : offlinePlan().label}
                </span>
              </div>

              <p className="mt-1 text-sm text-white/60">
                Automatically download videos you liked or saved and watch them without a
                connection.
              </p>

              {offlineUnlocked ? (
                <>
                  <div className={`mt-3 ${rowCardClass}`}>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">Offline Mode</div>
                      <p className="mt-0.5 text-xs text-white/60">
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
                      className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${
                        offlineMode ? "bg-white" : "bg-white/20"
                      }`}
                    >
                      <span
                        className={`h-5 w-5 rounded-full transition-transform ${
                          offlineMode ? "translate-x-5 bg-black" : "translate-x-0 bg-white"
                        }`}
                      />
                    </button>
                  </div>

                  {syncingOffline && (
                    <p className="mt-2 text-xs text-white/60">
                      {offlineSyncProgress
                        ? `Downloading ${offlineSyncProgress.current} of ${offlineSyncProgress.total}: ${offlineSyncProgress.title}`
                        : "Checking your liked and saved videos…"}
                    </p>
                  )}

                  <div className="mt-3 rounded-xl border border-white/10 bg-black/30 p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[13px] font-semibold text-white">
                        Offline storage: {formatStorage(offlineUsage?.used ?? 0)} /{" "}
                        {formatStorage(MAX_OFFLINE_BYTES)}
                      </p>
                      <span className="shrink-0 text-[11px] text-white/60">
                        {Number.isFinite(offlineUsage?.videoLimit ?? MAX_OFFLINE_VIDEOS)
                          ? `${offlineUsage?.count ?? 0} of ${offlineUsage?.videoLimit ?? MAX_OFFLINE_VIDEOS} videos`
                          : `${offlineUsage?.count ?? 0} videos · no count limit`}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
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
                        className="rounded-xl border border-red-400/30 px-3 py-1.5 text-xs font-semibold text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
                      >
                        {clearingDownloads ? "Clearing…" : "Clear Downloads"}
                      </button>
                      <button
                        type="button"
                        onClick={() => (window.location.href = "/offline")}
                        className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-white/90"
                      >
                        View Offline Videos →
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-3 flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-white/60" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">
                        Offline Mode requires {offlinePlan().label} or higher
                      </p>
                      <p className="mt-1 text-xs text-white/60">
                        Offline Mode is included with Plus, Pro, and VIP. Nothing is downloaded
                        until unlocked.
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowOfflinePaywall(true)}
                      className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90"
                    >
                      Turn on Offline Mode
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSubscriptions(true)}
                      className="rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                    >
                      View {offlinePlan().label} plans
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Music — Background Play */}
            <div className={cardClass}>
              <div className="flex items-center gap-2">
                <Music className="h-4 w-4 text-white/80" />
                <h3 className="text-base font-semibold text-white">Music</h3>
              </div>
              <div className={`mt-3 ${rowCardClass}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-medium text-white">
                    Background Play
                    {backgroundUnlocked ? (
                      <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-black">
                        VIP
                      </span>
                    ) : (
                      <Lock className="h-3 w-3 text-white/60" aria-label="VIP required" />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-white/60">{BACKGROUND_PLAY_HELP}</p>
                </div>
                {renderSwitch(
                  backgroundPlay,
                  () => {
                    if (!backgroundUnlocked) {
                      toast.error(`Background play is a ${backgroundPlayPlan().label} perk.`, {
                        action: { label: "Upgrade", onClick: () => setShowSubscriptions(true) },
                      });
                      return;
                    }
                    const next = !backgroundPlay;
                    setBackgroundPlayEnabled(next);
                    toast.success(next ? "Background Play ON" : "Background Play OFF");
                  },
                  "Toggle Background Play",
                  { usePressed: true },
                )}
              </div>
              {!backgroundUnlocked && (
                <button
                  type="button"
                  onClick={() => setShowSubscriptions(true)}
                  className="mt-3 w-full rounded-xl bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-white/90"
                >
                  View {backgroundPlayPlan().label} plans for Background Play
                </button>
              )}
              <p className="mt-2.5 text-xs text-white/60">
                {mediaSessionReady
                  ? "Lock-screen and notification controls are enabled — play, pause, next and previous work with the screen off."
                  : "This browser doesn't support lock-screen controls, but audio still keeps playing in the background."}
              </p>
              <p className="mt-1 text-xs text-amber-400/90">
                YouTube songs pause in the background — YouTube blocks it. Your own MP3s,
                royalty-free songs and downloaded songs play in the background.
              </p>
            </div>

            {/* Playback Behavior */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Feed Playback</h3>
              <div className="mt-3 space-y-2.5">
                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Auto-play next video</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      Scroll to the next video automatically when the current one finishes.
                    </p>
                  </div>
                  {renderSwitch(
                    autoNext,
                    () => {
                      const next = !autoNext;
                      setAutoNextEnabled(next);
                      toast.success(next ? "Auto-play next video ON" : "Auto-play next video OFF");
                    },
                    "Auto-play next video",
                  )}
                </div>

                <div className={rowCardClass}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">Low Data Mode</p>
                    <p className="mt-0.5 text-xs text-white/60">
                      Starts videos in 360p, pauses auto-play, loads smaller images, and skips
                      background preloading.
                    </p>
                  </div>
                  {renderSwitch(
                    lowDataMode,
                    () => {
                      const next = !lowDataMode;
                      setLowDataMode(next);
                      toast.success(next ? "Low Data Mode ON" : "Low Data Mode OFF");
                    },
                    "Low Data Mode",
                  )}
                </div>
              </div>
            </div>

            {/* Video quality */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Video Quality</h3>
              <p className="mt-1 text-sm text-white/60">
                Auto adjusts based on your connection. Pro unlocks 4K, and VIP unlocks 4K and 8K
                Ultra HD streaming.
              </p>
              <div className="mt-3 space-y-1.5">
                {QUALITY_OPTIONS.map((option) => {
                  const locked =
                    (option.id === "8k" && !qualityEntitlement.has8k) ||
                    (option.id === "4k" && !qualityEntitlement.has4k);
                  const active = !locked && videoQuality === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        if (locked) {
                          const target = planById(option.id === "8k" ? "8k" : "4k");
                          if (target) setUpgradeQualityPlan(target);
                          else setShowSubscriptions(true);
                          return;
                        }
                        setVideoQuality(option.id);
                        toast.success(`Video quality set to ${option.label}`);
                      }}
                      aria-pressed={active}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-white transition ${
                        active
                          ? "border-white/40 bg-white/15"
                          : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium text-white">
                          <span>
                            {option.label}
                            {option.id === "auto" ? " (recommended)" : ""}
                          </span>
                          {locked && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              <Lock className="h-2.5 w-2.5" />
                              {option.id === "8k" ? "VIP" : "Pro"}
                            </span>
                          )}
                        </span>
                        {option.hint && (
                          <span className="block text-xs text-white/60">{option.hint}</span>
                        )}
                      </span>
                      {active && <span className="shrink-0 text-sm font-bold text-white">✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Capture, Camera & Export Resolution */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">
                Camera, Live &amp; Studio Resolution
              </h3>
              <p className="mt-1 text-sm text-white/60">
                Choose how sharp camera recordings, photos, live streams, and templates export. 4K
                requires Pro, and 8K requires VIP.
              </p>
              <div className="mt-3 space-y-1.5">
                {CAPTURE_RESOLUTION_OPTIONS.map((option) => {
                  const locked =
                    (option.id === "8k" && !qualityEntitlement.has8k) ||
                    (option.id === "4k" && !qualityEntitlement.has4k);
                  const active = !locked && captureResolution === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        if (locked) {
                          const target = planById(option.id === "8k" ? "8k" : "4k");
                          if (target) setUpgradeQualityPlan(target);
                          else setShowSubscriptions(true);
                          return;
                        }
                        setCaptureResolution(option.id);
                        toast.success(`Capture resolution set to ${option.label}`);
                      }}
                      aria-pressed={active}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-white transition ${
                        active
                          ? "border-white/40 bg-white/15"
                          : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-sm font-medium text-white">
                          <span>{option.label}</span>
                          {(option.id === "8k" || option.id === "4k") &&
                            (locked ? (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                <Lock className="h-2.5 w-2.5" />
                                {option.id === "8k" ? "VIP" : "Pro"}
                              </span>
                            ) : (
                              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#25F4EE]">
                                UHD
                              </span>
                            ))}
                        </span>
                        <span className="block text-xs text-white/60">{option.hint}</span>
                      </span>
                      {active && <span className="shrink-0 text-sm font-bold text-white">✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {showSection("appearance") && (
          <section aria-label="Appearance and family" className="space-y-4">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-white/50">
              Appearance &amp; Family
            </h2>

            {/* Coolerup Kids & Parent Controls */}
            <div className={cardClass}>
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-400" />
                <h3 className="text-base font-semibold text-white">
                  Coolerup Kids &amp; Parent Controls
                </h3>
              </div>
              <p className="mt-1 text-sm text-white/60">
                Manage age groups, screen time limits, blocked creators, Kids watch history, or
                launch Coolerup Kids with your 4-digit Parent PIN.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Link
                  to="/parents"
                  className="flex min-h-[42px] items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                >
                  Open Parent Dashboard
                </Link>
                <button
                  type="button"
                  onClick={() => setKidsPinOpen(true)}
                  className="flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-sky-300"
                >
                  <Sparkles className="h-4 w-4" />
                  Enter Coolerup Kids
                </button>
              </div>
            </div>

            {/* Appearance */}
            <div className={cardClass}>
              <h3 className="text-base font-semibold text-white">Appearance</h3>
              <p className="mt-1 text-sm text-white/60">Choose an app theme.</p>
              <div className="mt-3">
                <ThemePicker theme={theme} changeTheme={changeTheme} />
              </div>
            </div>

            {/* App Customization & Tab Placement */}
            <div className={cardClass}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-rose-400" />
                    <h3 className="text-base font-semibold text-white">
                      Customize App &amp; Tab Layout
                    </h3>
                  </div>
                  <p className="mt-1 text-sm text-white/60">
                    Move tabs to top, bottom, or sides, reorder every nav item, and customize
                    colors, fonts, corners, and player controls.
                  </p>
                </div>
                <Link
                  to="/customize"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-rose-500 px-4 py-2 text-sm font-bold text-white transition hover:bg-rose-400"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  Open Customization Studio
                </Link>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <p className="text-xs font-semibold text-white/75">Feed Tabs Bar</p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(["top", "bottom", "hidden"] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => updateCustom({ topTabsPosition: pos })}
                        className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                          custom.topTabsPosition === pos
                            ? "bg-white text-black"
                            : "bg-white/[0.06] text-white/75 hover:bg-white/10"
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <p className="text-xs font-semibold text-white/75">Phone Navigation Bar</p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(["bottom", "top", "hidden"] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => updateCustom({ bottomNavPosition: pos })}
                        className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                          custom.bottomNavPosition === pos
                            ? "bg-white text-black"
                            : "bg-white/[0.06] text-white/75 hover:bg-white/10"
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <p className="text-xs font-semibold text-white/75">Desktop Sidebar</p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(["left", "right", "hidden"] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => updateCustom({ sidebarPosition: pos })}
                        className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                          custom.sidebarPosition === pos
                            ? "bg-white text-black"
                            : "bg-white/[0.06] text-white/75 hover:bg-white/10"
                        }`}
                      >
                        {pos}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/30 p-3">
                  <p className="text-xs font-semibold text-white/75">Video Action Rail</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(["right", "left"] as const).map((side) => (
                      <button
                        key={side}
                        type="button"
                        onClick={() => updateCustom({ actionRailSide: side })}
                        className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition ${
                          custom.actionRailSide === side
                            ? "bg-white text-black"
                            : "bg-white/[0.06] text-white/75 hover:bg-white/10"
                        }`}
                      >
                        {side} side
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        <Suspense fallback={<PanelSkeleton />}>
          <MoreSettings section={section} />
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
        {upgradeQualityPlan && (
          <Suspense fallback={null}>
            <PaymentSheet
              plan={upgradeQualityPlan}
              billing="monthly"
              handle={auth.handle}
              userId={auth.user?.id}
              sub={qualityEntitlement.sub}
              onClose={() => setUpgradeQualityPlan(null)}
              onSignIn={auth.signIn}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
}
