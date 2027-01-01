import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MessageCircle } from "lucide-react";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { Suspense, lazy, useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { SITE_SCHEMA, SITE_TITLE, SITE_DESCRIPTION } from "@/lib/siteIdentity";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { pingTikTokSync } from "../lib/tiktokHeartbeat";
import { restoreTakenDownContent } from "../lib/restoreContent";
import { scheduleIdle } from "../lib/performance";
import { installNoZoom } from "../lib/noZoom";
import { initPWAInstallListener } from "../lib/pwaInstall";
import { CallProvider } from "../lib/calls";
import { PhoneAuthDialog } from "../components/PhoneAuthDialog";
import { Toaster } from "sonner";
import { WellbeingWatcher } from "../components/WellbeingWatcher";
import { OnlineStatusWatcher } from "../lib/onlineStatus";
import { useSiteStatsHeartbeat } from "../lib/siteStats";
import { PushRegistrar } from "../components/PushRegistrar";
import { OfflineAutoDownloadWatcher } from "../components/OfflineAutoDownloadWatcher";
import { BanGate } from "../components/BanGate";
import { IdGate } from "../components/IdGate";
import { UpdateGate } from "../components/UpdateGate";
import { applyPrefs } from "../lib/prefs";
import { AuthProvider, useAuth } from "../hooks/useAuth";
import { resolveSupabaseUrl } from "../integrations/supabase/project";
import { SnowEffect } from "../components/SnowEffect";
import { LovableBadgeGuard } from "../components/LovableBadgeGuard";
import { SubscriptionSync } from "../components/SubscriptionSync";
import { ChristmasLiveAlerts } from "../components/ChristmasLiveAlerts";
import { ThemeSync } from "../components/ThemeSync";
import { MiniPlayer } from "../components/MiniPlayer";
import { CountryTestBanner } from "../components/CountryTestBanner";
import { hydrateParentControls, useKidsModeState } from "../lib/kidsMode";
import { USE_SOUND_EVENT, type PlayerTrack } from "../lib/songPlayer";
import type { Sound } from "../lib/sounds";
import { GMP_QUOTA_EXCEEDED_EVENT } from "../lib/googleMaps";
import { installGoogleMapsQuotaGuard } from "../lib/mapsQuotaGuard";
import { FirebaseProvider } from "../components/FirebaseProvider";

installGoogleMapsQuotaGuard();

const CallOverlay = lazy(() =>
  import("../components/CallOverlay").then((m) => ({ default: m.CallOverlay })),
);
const OnboardingRequiredDialog = lazy(() =>
  import("../components/OnboardingBanner").then((m) => ({
    default: m.OnboardingRequiredDialog,
  })),
);
const WarningNotice = lazy(() =>
  import("../components/WarningNotice").then((m) => ({ default: m.WarningNotice })),
);
const FollowerRewardWatcher = lazy(() =>
  import("../components/FollowerRewardModal").then((m) => ({
    default: m.FollowerRewardWatcher,
  })),
);
const EarningsWatcher = lazy(() =>
  import("../components/WalletBalance").then((m) => ({ default: m.EarningsWatcher })),
);
const KidsModeHome = lazy(() =>
  import("../components/KidsModeHome").then((m) => ({ default: m.KidsModeHome })),
);

// "Use this sound" can be tapped from the player dock on any screen, so the
// camera lives here rather than inside the Music route.
const RecordDialog = lazy(() =>
  import("../components/RecordDialog").then((m) => ({ default: m.RecordDialog })),
);

function UseSoundHandler() {
  const auth = useAuth();
  const [sound, setSound] = useState<Sound | null>(null);

  useEffect(() => {
    const onUse = (event: Event) => {
      const track = (event as CustomEvent<PlayerTrack>).detail;
      if (!track) return;
      setSound({
        id: track.soundId,
        title: track.title,
        audio_url: track.url,
        creator_username: track.artist.replace(/^@/, ""),
        uses_count: 0,
        created_at: "",
        original_video_id: null,
        source: track.source ?? "own",
        youtube_url: track.youtubeUrl ?? null,
        cover_url: track.coverUrl ?? null,
      });
    };
    window.addEventListener(USE_SOUND_EVENT, onUse);
    return () => window.removeEventListener(USE_SOUND_EVENT, onUse);
  }, []);

  if (!sound) return null;
  return (
    <Suspense fallback={null}>
      <RecordDialog
        open
        onOpenChange={(next) => {
          if (!next) setSound(null);
        }}
        username={auth.onboarding.username ?? auth.handle}
        sound={sound}
      />
    </Suspense>
  );
}
function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
          <Link
            to="/local"
            className="inline-flex items-center justify-center rounded-md border px-4 py-2 text-sm font-medium"
          >
            Open local mode
          </Link>
        </div>
      </div>
    </div>
  );
}

const COOLERUP_JSON_LD = JSON.stringify(SITE_SCHEMA);

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  staticData: { sitemap: false },
  head: () => {
    const explicitSupabaseUrl = import.meta.env["VITE_SUPABASE_URL"] as string | undefined;
    const explicitSupabaseKey = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as
      string | undefined;
    const supabaseOrigin =
      explicitSupabaseUrl || explicitSupabaseKey
        ? new URL(resolveSupabaseUrl(explicitSupabaseUrl)).origin
        : null;
    const preconnectHosts = supabaseOrigin ? [supabaseOrigin] : [];
    return {
      meta: [
        { charSet: "utf-8" },
        {
          name: "viewport",
          content:
            "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover",
        },
        {
          name: "google-site-verification",
          content: "J_3w6vyGOcsOQG9x7ajibFfeVElsQD8rh-oSn4lvZcY",
        },
        { title: SITE_TITLE },
        {
          name: "description",
          content: SITE_DESCRIPTION,
        },
        { name: "author", content: "Drew McLawhorn" },
        { property: "og:type", content: "website" },
        { property: "og:site_name", content: "Coolerup" },
        { property: "og:title", content: SITE_TITLE },
        {
          property: "og:description",
          content: SITE_DESCRIPTION,
        },

        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: SITE_TITLE },
        {
          name: "twitter:description",
          content: SITE_DESCRIPTION,
        },

        { name: "theme-color", content: "#000000" },
        { name: "mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-capable", content: "yes" },
        { name: "apple-mobile-web-app-status-bar-style", content: "black" },
        { name: "apple-mobile-web-app-title", content: "Coolerup" },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "manifest", href: "/manifest.json" },
        { rel: "icon", type: "image/png", href: "/favicon.png" },
        { rel: "apple-touch-icon", href: "/icons/icon-192.png" },
        { rel: "preconnect", href: "https://fonts.googleapis.com" },
        { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
        ...preconnectHosts.flatMap((origin) => [
          {
            rel: "preconnect" as const,
            href: origin,
            crossOrigin: "anonymous" as const,
          },
          { rel: "dns-prefetch" as const, href: origin },
        ]),
        { rel: "preconnect", href: "https://api.audius.co" },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Archivo+Black&family=Fredoka:wght@500;600&family=Manrope:wght@400;500;600;700;800&family=Orbitron:wght@600;700&family=Space+Grotesk:ital,wght@0,500;0,600;1,600&display=swap",
        },
      ],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: COOLERUP_JSON_LD }} />
      </head>
      <body className="bg-background text-foreground">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * After a fresh Google/Apple/email signup the account is seconds old, so send
 * it to /onboarding instead of For You. Old accounts are never redirected —
 * they keep browsing and just see the yellow banner.
 */
function OnboardingGate() {
  const auth = useAuth();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    if (!auth.ready || !auth.user || !auth.onboarding.ready) return;
    if (!auth.onboarding.needsOnboarding || !auth.onboarding.isNewUser) return;
    if (pathname === "/onboarding") return;
    // Redirect at most once per account per session. Without this, the moment
    // right after "Finish" (before the refreshed profile lands) could bounce
    // the user back to /onboarding.
    try {
      const key = `loop-onboarding-redirected:${auth.user.id}`;
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      /* private mode — still redirect */
    }
    void router.navigate({ to: "/onboarding" });
  }, [
    auth.ready,
    auth.user,
    auth.onboarding.ready,
    auth.onboarding.needsOnboarding,
    auth.onboarding.isNewUser,
    pathname,
    router,
  ]);

  return null;
}

function AppShellWithKidsLock() {
  const auth = useAuth();
  const { active: kidsActive } = useKidsModeState();

  useEffect(() => {
    if (auth.user?.id) {
      void hydrateParentControls(auth.user.id);
    }
  }, [auth.user?.id]);

  // Restore main dark theme whenever leaving Kids Mode.
  useEffect(() => {
    if (!kidsActive) {
      applyPrefs();
    }
  }, [kidsActive]);

  if (kidsActive) {
    return (
      <>
        <CountryTestBanner />
        <UpdateGate>
          <BanGate>
            <IdGate>
              <Suspense fallback={null}>
                <KidsModeHome />
              </Suspense>
            </IdGate>
          </BanGate>
        </UpdateGate>
        <Toaster theme="light" position="top-center" />
        <LovableBadgeGuard />
      </>
    );
  }

  return (
    <>
      <CountryTestBanner />
      <CallProvider>
        <OnboardingGate />
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        {/* UpdateGate sits outermost: when a deploy is in progress, or a newer
            build has shipped, it unmounts the entire app — BanGate included. */}
        <UpdateGate>
          <BanGate>
            <IdGate>
              <Outlet />
            </IdGate>
          </BanGate>
        </UpdateGate>
        <Suspense fallback={null}>
          <CallOverlay />
          {/* Level 2 Auto Moderation: "This might break rules. Edit it?" */}
          <WarningNotice />
          {/* Creator fund: celebrates the $1 first-follower reward exactly once. */}
          <FollowerRewardWatcher />
          <EarningsWatcher />
        </Suspense>
        <WellbeingWatcher />
        <OnlineStatusWatcher />
        <OfflineAutoDownloadWatcher />
        <PushRegistrar />
      </CallProvider>
      <PhoneAuthDialog />
      <Suspense fallback={null}>
        <OnboardingRequiredDialog />
      </Suspense>
      <Toaster theme="dark" position="top-center" />
      {/* 50 falling white dots, Nov 15 2026 -> Jan 1 2027 only. */}
      <SnowEffect />
      {/* Music tab: the mini player lives at the root so the song keeps
          playing when you switch top tabs, lock the phone, or leave the app. */}
      <MiniPlayer />
      <UseSoundHandler />
      <SubscriptionSync />
      {/* Dec 24 6PM + Dec 25 11:30AM alerts for people who set a reminder. */}
      <ChristmasLiveAlerts userId={auth.user?.id} />
      <ThemeSync />
      <LovableBadgeGuard />
    </>
  );
}

function OnlineApp() {
  useSiteStatsHeartbeat();
  return (
    <FirebaseProvider>
      <AuthProvider>
        <AppShellWithKidsLock />
      </AuthProvider>
    </FirebaseProvider>
  );
}

function GoogleMapsQuotaBanner() {
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener(GMP_QUOTA_EXCEEDED_EVENT, onQuotaExceeded);
    return () => window.removeEventListener(GMP_QUOTA_EXCEEDED_EVENT, onQuotaExceeded);
  }, []);

  if (!quotaExceeded) return null;

  return (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{" "}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-950 hover:text-amber-800"
        >
          maps developer site
        </a>{" "}
        for instructions to update your account.
      </span>
    </div>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const isLocal = useRouterState({
    select: (s) => s.location.pathname.replace(/\/$/, "") === "/local",
  });

  useEffect(() => {
    installGoogleMapsQuotaGuard();
    initPWAInstallListener();
    applyPrefs();
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    mq?.addEventListener?.("change", applyPrefs);
    return () => mq?.removeEventListener?.("change", applyPrefs);
  }, []);

  // Register the root-scoped service worker in secure contexts so Chromium can
  // install Coolerup as a standalone WebAPK app (not a shortcut) and handle push.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    if (typeof window !== "undefined" && !window.isSecureContext) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);

  // The app never zooms: pinch, double-tap and keyboard/scroll zoom are off.
  useEffect(() => installNoZoom(), []);

  // Nudge the TikTok ingestion job and run content-restore checks after boot
  // hydration/first frame settles so the initial feed load gets full bandwidth.
  useEffect(() => {
    if (isLocal) return;
    return scheduleIdle(() => {
      pingTikTokSync();
      void restoreTakenDownContent();
    }, 800);
  }, [isLocal]);

  return (
    <QueryClientProvider client={queryClient}>
      <GoogleMapsQuotaBanner />
      {isLocal ? <Outlet /> : <OnlineApp />}
    </QueryClientProvider>
  );
}
