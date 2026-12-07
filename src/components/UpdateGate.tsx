import { useEffect, useState } from "react";
import { Loader2, LogIn, LogOut, RefreshCw, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { reloadIntoNewBuild, watchForUpdate } from "@/lib/appBuild";
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  canBypassMaintenance,
  watchAppStatus,
  type AppStatus,
} from "@/lib/maintenance";

/**
 * App-wide update gate — the "shut the app down" switch.
 *
 * Two ways the app goes dark, both mounted here so they cover every route:
 *
 *  1. Maintenance. An admin flips `app_settings.is_maintenance` (Admin → Update
 *     mode) before publishing. Every open client stops rendering the app and
 *     shows a holding page, except the verified owner account (@drewmclawhorn3),
 *     who can keep using the app and bring it back up from /admin.
 *
 *  2. Stale build. Each build carries an id. When the server reports a
 *     different id than the one this tab booted with, a newer build is live:
 *     the tab shuts down and reloads itself into it.
 *
 * Shutting down means literally unmounting `children` — no feed timers, no
 * video playback, no sockets, no writes from old code.
 *
 * Fails open on purpose (same rule as BanGate): if the status can't be read,
 * the app runs. Locking everyone out because of one dropped request is worse
 * than letting a stale tab live another minute.
 */

const RELOAD_SECONDS = 5;

type Shutdown =
  { kind: "maintenance"; status: AppStatus } | { kind: "stale"; serverBuild: string } | null;

export function UpdateGate({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const [shutdown, setShutdown] = useState<Shutdown>(null);
  const [seconds, setSeconds] = useState(RELOAD_SECONDS);
  const [reloading, setReloading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Maintenance switch.
  useEffect(() => {
    const stop = watchAppStatus({
      onChange: (status) => {
        setShutdown((current) => {
          if (status.maintenance) return { kind: "maintenance", status };
          // Switch flipped back off: only clear a maintenance shutdown.
          return current?.kind === "maintenance" ? null : current;
        });
      },
    });
    return stop;
  }, []);

  // New build shipped.
  useEffect(() => {
    const stop = watchForUpdate({
      onStale: (serverBuild) => setShutdown({ kind: "stale", serverBuild }),
    });
    return stop;
  }, []);

  const isStale = shutdown?.kind === "stale";
  const ownerMaintenanceBypass = canBypassMaintenance({
    userId: auth.user?.id,
    handle: auth.handle,
    isAdmin: auth.isAdmin,
  });

  // Countdown then reload. A stale client is never allowed to keep running: if
  // the reload is blocked, the page still stays shut down.
  useEffect(() => {
    if (!isStale) return;
    setSeconds(RELOAD_SECONDS);
    const tick = setInterval(() => {
      setSeconds((s) => {
        if (s <= 1) {
          clearInterval(tick);
          setReloading(true);
          void reloadIntoNewBuild();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [isStale]);

  if (!shutdown) return <>{children}</>;

  if (shutdown.kind === "maintenance" && ownerMaintenanceBypass) {
    return <>{children}</>;
  }

  if (shutdown.kind === "stale") {
    return (
      <ShutdownScreen
        icon={<RefreshCw className="h-8 w-8 text-primary" />}
        title="Coolerup just updated"
        body="A new version is live. Reloading you now so you don't hit bugs from the old one."
        footer={
          <Button
            className="w-full"
            onClick={() => {
              setReloading(true);
              void reloadIntoNewBuild();
            }}
            disabled={reloading}
          >
            {reloading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reloading…
              </>
            ) : (
              `Reload now (${seconds})`
            )}
          </Button>
        }
      />
    );
  }

  return (
    <ShutdownScreen
      icon={<Wrench className="h-8 w-8 text-primary" />}
      title="Coolerup is updating"
      body={shutdown.status.message || DEFAULT_MAINTENANCE_MESSAGE}
      footer={
        auth.ready ? (
          auth.user ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true);
                try {
                  await auth.signOut();
                } finally {
                  setSigningOut(false);
                }
              }}
            >
              {signingOut ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Signing out…
                </>
              ) : (
                <>
                  <LogOut className="mr-1.5 h-3.5 w-3.5" />
                  Sign out
                </>
              )}
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => void auth.signIn()}
            >
              <LogIn className="mr-1.5 h-3.5 w-3.5" />
              Owner sign in
            </Button>
          )
        ) : null
      }
    />
  );
}

function ShutdownScreen({
  icon,
  title,
  body,
  footer,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  footer: React.ReactNode;
}) {
  return (
    <main
      role="alertdialog"
      aria-live="assertive"
      aria-label={title}
      className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-background px-6 text-center"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/15">
        {icon}
      </div>
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
      <div className="mt-2 flex w-full max-w-xs flex-col items-center gap-3">{footer}</div>
    </main>
  );
}
