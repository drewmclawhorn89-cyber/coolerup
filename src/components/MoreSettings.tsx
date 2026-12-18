import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";

import { allPrefs, readPref as read, writePref as write } from "@/lib/prefs";
import { saveSetting } from "@/lib/accountSettings";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { deleteMyAccount } from "@/lib/push.functions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { announcePushPref, ensurePushSubscription } from "@/lib/push-client";
import {
  isChristmasTestOwner,
  setChristmasTestMode,
  useChristmasTestMode,
} from "@/lib/christmas-test";
import {
  CHRISTMAS_LIVE_TEST_PRESETS,
  CHRISTMAS_LIVE_TITLE,
  activeChristmasLiveTestPreset,
  christmasLiveTestPresetIso,
  christmasLiveTestStateLabel,
  setChristmasLiveTestClock,
  useChristmasLiveClock,
  useChristmasLiveTestClock,
  type ChristmasLiveTestPresetId,
} from "@/lib/christmasLive";

import { ChevronRight } from "lucide-react";

function Toggle({
  id,
  label,
  desc,
  def = false,
}: {
  id: string;
  label: string;
  desc?: string;
  def?: boolean;
}) {
  const [on, setOn] = useState(read(id, String(def)) === "true");
  const change = async (v: boolean) => {
    if (v && id.startsWith("n-")) {
      // Turning any notification category on registers this device for Web Push
      // so the alert can arrive even when the app is closed.
      const ok = await ensurePushSubscription();
      if (!ok && typeof Notification !== "undefined" && Notification.permission === "denied") {
        toast("Browser notifications are blocked. Enable them in your browser settings.");
      }
      announcePushPref(true);
    }
    setOn(v);
    void saveSetting(id, String(v));
  };
  return (
    <div className="flex items-center justify-between gap-3 border-t border-white/10 py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <div className="text-sm font-medium text-white">{label}</div>
        {desc && <div className="mt-0.5 text-xs text-white/60">{desc}</div>}
      </div>
      <Switch checked={on} onCheckedChange={(v) => void change(v)} aria-label={label} />
    </div>
  );
}

function Choice({
  id,
  label,
  options,
  def,
}: {
  id: string;
  label: string;
  options: string[];
  def: string;
}) {
  const [v, setV] = useState(read(id, def));
  return (
    <div className="flex items-center justify-between gap-3 border-t border-white/10 py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="text-sm font-medium text-white">{label}</div>
      <select
        value={v}
        onChange={(e) => {
          setV(e.target.value);
          void saveSetting(id, e.target.value);
        }}
        className="rounded-xl border border-white/15 bg-black/50 px-3 py-1.5 text-sm text-white focus:border-white/40 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </div>
  );
}

function Row({
  label,
  desc,
  onClick,
  danger,
  to,
}: {
  label: string;
  desc?: string;
  onClick?: () => void;
  danger?: boolean;
  to?: string;
}) {
  const cls = `flex w-full items-center justify-between gap-3 border-t border-white/10 py-3 text-left transition-colors hover:bg-white/[0.02] first:border-t-0 first:pt-0 last:pb-0 ${danger ? "text-red-400" : "text-white"}`;
  const inner = (
    <>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {desc && <span className="mt-0.5 block text-xs text-white/60">{desc}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/40" />
    </>
  );
  if (to) {
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  }
  return (
    <button onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
    <h2 className="mb-3 text-base font-semibold text-white">{title}</h2>
    {children}
  </div>
);

/**
 * Owner-only switch that forces the Christmas Update on for this device.
 *
 * The real update is date-gated (Nov 15 - Jan 1), so without this there is no
 * way to check the snow, lights, gifts and seasonal Codes tab out of season.
 * The flag is local to the browser and never reaches the database.
 */
function ChristmasTestCard() {
  const on = useChristmasTestMode();
  const change = (v: boolean) => {
    setChristmasTestMode(v);
    toast.success(v ? "Christmas Update preview is on" : "Christmas Update preview is off");
  };
  return (
    <Card title="Christmas update (owner)">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium">Test the Christmas Update</div>
          <div className="text-sm text-muted-foreground">
            Preview the snow, lights, gifts and seasonal Codes tab on this device, even outside Nov
            15 - Jan 1. Only you see this switch, and it only affects this browser.
          </div>
        </div>
        <Switch checked={on} onCheckedChange={change} aria-label="Test the Christmas Update" />
      </div>
    </Card>
  );
}

/**
 * Owner-only test mode for the Christmas Live event.
 *
 * The stage is date-gated (Dec 25 18:00 -> Dec 27 18:00), so for most of the
 * year there is no way to look at the "stage open" or "stage closed" states.
 * These buttons pin the shared Christmas Live clock to one moment in each
 * state, which moves the banner, the event page and the stage together.
 *
 * The pin is local to this browser, never reaches the database and never
 * changes what any other account sees.
 */
export function ChristmasLiveTestCard() {
  const pinned = useChristmasLiveTestClock();
  const now = useChristmasLiveClock();
  const active = activeChristmasLiveTestPreset(pinned);
  const state = christmasLiveTestStateLabel(now);

  const pick = (id: ChristmasLiveTestPresetId, label: string) => {
    setChristmasLiveTestClock(christmasLiveTestPresetIso(id));
    toast.success(`Clock pinned to ${label}`);
  };

  const reset = () => {
    setChristmasLiveTestClock(null);
    toast.success("Back to the real clock");
  };

  return (
    <Card title="Christmas live event (owner)">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Clock</span>
        <span
          className={
            pinned
              ? "rounded-full bg-amber-500 px-2 py-0.5 text-xs font-semibold text-white"
              : "rounded-full bg-muted px-2 py-0.5 text-xs font-semibold"
          }
        >
          {pinned ? "pinned" : "real time"}
        </span>
        <span className="text-muted-foreground">{now.toLocaleString()}</span>
        <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">
          {state}
        </span>
      </div>

      <p className="mb-3 text-sm text-muted-foreground">
        Jump {CHRISTMAS_LIVE_TITLE} to any moment in its year so you can check the banner, the event
        page and the stage out of season. Only you see this switch, it only changes this browser,
        and it never touches the database or anyone else&apos;s account.
      </p>

      <div className="grid gap-2">
        {CHRISTMAS_LIVE_TEST_PRESETS.map((preset) => {
          const selected = active?.id === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => pick(preset.id, preset.label)}
              aria-pressed={selected}
              className={
                selected
                  ? "rounded-md border border-red-600 bg-red-600/10 px-3 py-2 text-left"
                  : "rounded-md border px-3 py-2 text-left transition hover:bg-muted"
              }
            >
              <span className="block text-sm font-medium">{preset.label}</span>
              <span className="block text-xs text-muted-foreground">{preset.expect}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={reset}
          disabled={!pinned}
          className="rounded-md border px-3 py-1.5 text-sm font-medium transition hover:bg-muted disabled:opacity-50"
        >
          Back to real time
        </button>
        <a
          href="/christmas-live"
          className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-bold text-white transition hover:bg-red-500"
        >
          Enter Christmas Land →
        </a>
      </div>
    </Card>
  );
}

const WHO = ["Everyone", "Friends", "Only me"];

const INFO: Record<string, string[]> = {
  "Help center": [
    "Edit your profile, handle and links from the top of Settings.",
    "Tap Share → Save for offline on a video to watch it without a connection.",
    "Block or report anyone from their profile or from a video's menu.",
  ],
  "Community guidelines": [
    "Be kind. No harassment, hate speech, threats or bullying.",
    "No nudity, graphic violence or content that endangers minors.",
    "Only post content you have the right to share.",
    "Accounts that repeatedly break these rules may be banned.",
  ],
  "Terms of service": [
    "You are responsible for the content you post and your account activity.",
    "You grant Coolerup a licence to host and display the content you upload.",
    "We may remove content or suspend accounts that violate our guidelines.",
  ],
  "Privacy policy": [
    "We store your profile, videos, likes, follows and messages to run the app.",
    "Your display preferences are stored on your device.",
    "You can download your data or delete your account at any time in Settings.",
  ],
};

export { WellbeingWatcher } from "./WellbeingWatcher";

export function MoreSettings({
  section = "all",
}: {
  section?: "all" | "account" | "privacy" | "playback" | "notifications" | "appearance";
}) {
  const auth = useAuth();
  const [info, setInfo] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (target: "account" | "privacy" | "playback" | "notifications" | "appearance") =>
    section === "all" || section === target;
  const needAuth = () => {
    if (auth.user) return false;
    toast.error("Sign in first");
    return true;
  };

  const keywords = () => {
    const v = window.prompt(
      "Hide videos whose caption contains these words (comma separated):",
      read("keywords", ""),
    );
    if (v === null) return;
    write("keywords", v);
    toast.success(v.trim() ? "Keyword filter saved" : "Keyword filter cleared");
  };
  const devices = async () => {
    if (needAuth()) return;
    if (!window.confirm("Sign out of all other devices?")) return;
    const { error } = await supabase.auth.signOut({ scope: "others" });
    if (error) toast.error("Couldn't sign out other devices");
    else toast.success("Signed out of all other devices");
  };
  const password = async () => {
    if (needAuth()) return;
    const pw = window.prompt("Enter a new password (at least 8 characters):");
    if (pw === null) return;
    if (pw.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) toast.error(error.message || "Couldn't change password");
    else toast.success("Password updated");
  };
  const exportData = async () => {
    if (needAuth()) return;
    const uid = auth.user!.id;
    const [vids, follows] = await Promise.all([
      supabase
        .from("videos")
        .select("*")
        .eq("username", auth.handle ?? ""),
      supabase.from("follows").select("*").eq("follower_id", uid),
    ]);
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            profile: auth.profile,
            settings: allPrefs(),
            videos: vids.data ?? [],
            following: follows.data ?? [],
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "coolerup-data.json";
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success("Your data was downloaded");
  };
  const report = () => {
    const text = window.prompt("Describe the problem:");
    if (!text?.trim()) return;
    window.location.href = `mailto:?subject=${encodeURIComponent("Coolerup problem report")}&body=${encodeURIComponent(text)}`;
  };
  const clearCache = async () => {
    try {
      const ks = await caches.keys();
      await Promise.all(ks.map((k) => caches.delete(k)));
    } catch {
      /* ignore */
    }
    toast.success("Cache cleared");
  };
  const runConfirmed = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === "delete") await deleteMyAccount();
      await supabase.auth.signOut();
      toast.success(
        confirm === "delete" ? "Account deleted" : "Signed out. Sign in again to reactivate.",
      );
      setConfirm(null);
      window.location.href = "/";
    } catch {
      toast.error("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const open = (t: string) => () => setInfo(t);

  return (
    <>
      {show("account") && isChristmasTestOwner(auth.handle) && (
        <>
          <ChristmasTestCard />
          <ChristmasLiveTestCard />
        </>
      )}
      {show("notifications") && (
        <Card title="Push notifications">
          <Toggle id="n-likes" label="Likes" def />
          <Toggle id="n-comments" label="Comments" def />
          <Toggle id="n-followers" label="New followers" def />
          <Toggle id="n-mentions" label="Mentions and tags" def />
          <Toggle id="n-messages" label="Direct messages" def />
        </Card>
      )}
      {show("privacy") && (
        <Card title="Privacy and interactions">
          <Choice id="who-comment" label="Who can comment" options={WHO} def="Everyone" />
          <Toggle id="allow-download" label="Allow downloads of your videos" def />
          <Toggle id="suggest-account" label="Suggest your account to others" def />
        </Card>
      )}
      {show("playback") && (
        <Card title="Content preferences">
          <Row
            label="Watch History"
            desc="View or clear videos you've watched"
            to="/watch-history"
          />
          <Toggle
            id="autoplay"
            label="Autoplay videos"
            desc="Start videos playing automatically as you scroll"
            def
          />
          <Toggle id="captions" label="Always show captions" />
          <Toggle
            id="restricted"
            label="Restricted mode"
            desc="Limit content that may not be right for everyone"
          />
          <Toggle
            id="lite-mode"
            label="Lite mode"
            desc="Load one video at a time and skip preloading on slow connections"
          />
          <Toggle
            id="data-saver"
            label="Data saver"
            desc="Use less mobile data (turns on automatically on 2G)"
          />
          <Toggle id="wifi-upload" label="Upload over Wi-Fi only" />
          <Choice
            id="language"
            label="App language"
            options={["English", "Español", "Français", "Deutsch", "Português"]}
            def="English"
          />
          <Row
            label="Not interested / keywords"
            desc="Filter videos by keyword"
            onClick={keywords}
          />
        </Card>
      )}
      {show("appearance") && (
        <Card title="Digital wellbeing">
          <Choice
            id="screen-time"
            label="Daily screen time limit"
            options={["Off", "30 min", "1 hour", "2 hours", "3 hours"]}
            def="Off"
          />
          <Choice
            id="break-reminder"
            label="Screen time breaks"
            options={["Off", "Every 30 min", "Every hour"]}
            def="Off"
          />
          <Toggle id="sleep-reminder" label="Sleep reminders" />
        </Card>
      )}
      {show("account") && (
        <Card title="Security and login">
          <Row label="Manage devices" onClick={() => void devices()} />
          <Row label="Change password" onClick={() => void password()} />
          <Row label="Download your data" onClick={() => void exportData()} />
        </Card>
      )}
      {show("appearance") && (
        <Card title="Accessibility">
          <Toggle id="reduce-motion" label="Reduce motion" />
          <Toggle id="large-text" label="Larger text" />
          <Toggle id="haptics" label="Haptic feedback" def />
        </Card>
      )}
      {show("playback") && (
        <>
          <Card title="Cache and storage">
            <Row
              label="Clear cache"
              desc="Frees up space used by temporary files"
              onClick={() => void clearCache()}
            />
          </Card>
          <Card title="LIVE streaming">
            <Row
              label="Peer-to-peer beta"
              desc="LIVE video is peer-to-peer, so connection quality depends on viewers' networks"
            />
          </Card>
        </>
      )}
      {show("account") && (
        <>
          <Card title="Support and about">
            <Row label="About Coolerup" to="/about" />
            <Row label="Updates & live stats" to="/updates" />
            <Row label="Report a problem" onClick={report} />
            <Row label="Help center" onClick={open("Help center")} />
            <Row label="Community guidelines" onClick={open("Community guidelines")} />
            <Row label="Terms of service" onClick={open("Terms of service")} />
            <Row label="Privacy policy" to="/privacy" />
          </Card>
          <Card title="Account control">
            <Row
              label="Deactivate account"
              onClick={() => !needAuth() && setConfirm("deactivate")}
              danger
            />
            <Row
              label="Delete account"
              onClick={() => !needAuth() && setConfirm("delete")}
              danger
            />
          </Card>
        </>
      )}
      <Dialog open={!!info} onOpenChange={(o) => !o && setInfo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{info}</DialogTitle>
          </DialogHeader>
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {(info ? (INFO[info] ?? []) : []).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      <Dialog open={!!confirm} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "delete" ? "Delete account?" : "Deactivate account?"}
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {confirm === "delete"
              ? "This permanently deletes your account and cannot be undone."
              : "You'll be signed out. Sign in again any time to reactivate."}
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setConfirm(null)}
              disabled={busy}
              className="rounded-md border px-4 py-2"
            >
              Cancel
            </button>
            <button
              onClick={() => void runConfirmed()}
              disabled={busy}
              className="rounded-md bg-destructive px-4 py-2 text-white"
            >
              {busy ? "Working..." : confirm === "delete" ? "Delete" : "Deactivate"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
