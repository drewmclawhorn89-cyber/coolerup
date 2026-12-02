import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  Ban,
  Check,
  Clock,
  History,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normaliseHandle } from "@/lib/safety";
import { formatWatchedWhen } from "@/lib/watchHistory";
import {
  changeParentPin,
  checkParentPin,
  clearKidWatchHistory,
  enterKidsModeWithPin,
  hasParentPin,
  hydrateKidWatchHistory,
  hydrateParentControls,
  isValidPinFormat,
  KID_AGE_GROUPS,
  KID_TIME_LIMIT_OPTIONS,
  resetKidsSessionTimer,
  setupParentPin,
  updateParentControls,
  useKidsModeState,
  type KidAgeGroup,
} from "@/lib/kidsMode";

type ParentDashboardProps = {
  /** Set true in unit tests when already PIN-unlocked, or false (default) to enforce PIN gate. */
  initiallyUnlocked?: boolean;
  onEnterKidsMode?: () => void;
};

export function ParentDashboard({
  initiallyUnlocked = false,
  onEnterKidsMode,
}: ParentDashboardProps) {
  const auth = useAuth();
  const { controls, elapsedSeconds, watchHistory } = useKidsModeState();

  const [unlocked, setUnlocked] = useState<boolean>(initiallyUnlocked);
  const [verifiedPin, setVerifiedPin] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState<boolean>(() => !hasParentPin());
  const [gatePin, setGatePin] = useState("");
  const [gateConfirm, setGateConfirm] = useState("");
  const [gateError, setGateError] = useState<string | null>(null);

  const [creatorInput, setCreatorInput] = useState("");
  const [videoIdInput, setVideoIdInput] = useState("");

  const [currentPinInput, setCurrentPinInput] = useState("");
  const [nextPinInput, setNextPinInput] = useState("");

  useEffect(() => {
    setNeedsSetup(!hasParentPin());
  }, [controls.pinHash]);

  useEffect(() => {
    if (!auth.user?.id) return;
    void hydrateParentControls(auth.user.id);
    void hydrateKidWatchHistory(auth.user.id);
  }, [auth.user?.id]);

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setGateError(null);
    const clean = gatePin.replace(/\D/g, "").slice(0, 4);
    if (!isValidPinFormat(clean)) {
      setGateError("Enter a 4-digit Parent PIN.");
      return;
    }

    if (needsSetup) {
      const cleanConfirm = gateConfirm.replace(/\D/g, "").slice(0, 4);
      if (clean !== cleanConfirm) {
        setGateError("Those two PINs do not match.");
        return;
      }
      const res = await setupParentPin(clean, auth.user?.id);
      if (!res.ok) {
        setGateError(res.error ?? "Could not save PIN.");
        return;
      }
      setVerifiedPin(clean);
      setUnlocked(true);
      toast.success("Parent PIN saved");
      return;
    }

    const ok = await checkParentPin(clean);
    if (!ok) {
      setGateError("Wrong Parent PIN.");
      setGatePin("");
      return;
    }
    setVerifiedPin(clean);
    setUnlocked(true);
  };

  if (!unlocked) {
    return (
      <section
        aria-label="Parent Controls Lock"
        className="mx-auto w-full max-w-md rounded-2xl border border-white/20 bg-card p-6 text-white"
      >
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold">
              {needsSetup ? "Create Parent PIN" : "Parent Dashboard"}
            </h2>
            <p className="text-xs text-white/70">
              {needsSetup
                ? "Set a 4-digit PIN to protect Parent Controls and Coolerup Kids."
                : "Enter your 4-digit Parent PIN to manage Coolerup Kids."}
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="parent-gate-pin">4-digit Parent PIN</Label>
            <Input
              id="parent-gate-pin"
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={gatePin}
              onChange={(e) => {
                setGateError(null);
                setGatePin(e.target.value.replace(/\D/g, "").slice(0, 4));
              }}
              placeholder="••••"
              className="h-11 text-center font-mono text-xl tracking-[0.5em]"
            />
          </div>

          {needsSetup && (
            <div className="space-y-1.5">
              <Label htmlFor="parent-gate-pin-confirm">Confirm 4-digit PIN</Label>
              <Input
                id="parent-gate-pin-confirm"
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={gateConfirm}
                onChange={(e) => {
                  setGateError(null);
                  setGateConfirm(e.target.value.replace(/\D/g, "").slice(0, 4));
                }}
                placeholder="••••"
                className="h-11 text-center font-mono text-xl tracking-[0.5em]"
              />
            </div>
          )}

          {gateError && (
            <p role="alert" className="text-xs font-semibold text-rose-400">
              {gateError}
            </p>
          )}

          <Button type="submit" className="w-full rounded-xl bg-sky-500 font-bold text-slate-950">
            {needsSetup ? "Save PIN & Open Dashboard" : "Unlock Parent Dashboard"}
          </Button>
        </form>
      </section>
    );
  }

  const handleSelectAgeGroup = async (ageGroup: KidAgeGroup) => {
    await updateParentControls({ ageGroup }, auth.user?.id);
    toast.success(`Kids age group set to ${KID_AGE_GROUPS.find((g) => g.id === ageGroup)?.label}`);
  };

  const handleSelectTimeLimit = async (minutes: number | null) => {
    await updateParentControls({ timeLimitMinutes: minutes }, auth.user?.id);
    toast.success(minutes ? `Kids time limit set to ${minutes} minutes` : "Time limit turned off");
  };

  const handleBlockCreator = async (handleRaw: string) => {
    const clean = normaliseHandle(handleRaw);
    if (!clean) return;
    if (controls.blockedCreators.includes(clean)) {
      toast.message(`@${clean} is already blocked in Kids Mode`);
      return;
    }
    await updateParentControls(
      { blockedCreators: [...controls.blockedCreators, clean] },
      auth.user?.id,
    );
    setCreatorInput("");
    toast.success(`Blocked @${clean} from Kids Mode`);
  };

  const handleUnblockCreator = async (handle: string) => {
    await updateParentControls(
      { blockedCreators: controls.blockedCreators.filter((c) => c !== handle) },
      auth.user?.id,
    );
    toast.success(`Unblocked @${handle}`);
  };

  const handleBlockVideo = async (videoIdRaw: string) => {
    const clean = videoIdRaw.trim();
    if (!clean) return;
    if (controls.blockedVideoIds.includes(clean)) {
      toast.message("That video is already blocked in Kids Mode");
      return;
    }
    await updateParentControls(
      { blockedVideoIds: [...controls.blockedVideoIds, clean] },
      auth.user?.id,
    );
    setVideoIdInput("");
    toast.success("Video blocked from Kids Mode");
  };

  const handleUnblockVideo = async (videoId: string) => {
    await updateParentControls(
      { blockedVideoIds: controls.blockedVideoIds.filter((id) => id !== videoId) },
      auth.user?.id,
    );
    toast.success("Video unblocked");
  };

  const handleChangePin = async (e: FormEvent) => {
    e.preventDefault();
    const res = await changeParentPin(currentPinInput, nextPinInput, auth.user?.id);
    if (!res.ok) {
      toast.error(res.error ?? "Could not change PIN");
      return;
    }
    setVerifiedPin(nextPinInput.trim());
    setCurrentPinInput("");
    setNextPinInput("");
    toast.success("Parent PIN updated");
  };

  const launchKidsMode = async () => {
    if (verifiedPin) {
      const res = await enterKidsModeWithPin(verifiedPin);
      if (res.ok) {
        onEnterKidsMode?.();
        return;
      }
    }
    const promptPin = currentPinInput.trim();
    if (isValidPinFormat(promptPin)) {
      const res = await enterKidsModeWithPin(promptPin);
      if (res.ok) {
        onEnterKidsMode?.();
        return;
      }
    }
    toast.error("Use the Coolerup Kids button and enter your Parent PIN to launch.");
  };

  const elapsedMinutes = Math.floor(elapsedSeconds / 60);

  return (
    <div className="space-y-6 text-white">
      {/* Header + Quick Launch */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/40 bg-sky-950/30 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500 text-slate-950">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Coolerup Kids Parent Controls</h2>
            <p className="text-xs text-white/70">
              Only admin-approved kid-safe videos show in Kids Mode. No ads, comments, or DMs.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {auth.isAdmin && (
            <Button asChild variant="outline" size="sm" className="border-white/25 text-white">
              <Link to="/admin" search={{ tab: "kids" }}>
                <ShieldCheck className="mr-1.5 h-4 w-4" />
                Mark Videos Kid Safe
              </Link>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => void launchKidsMode()}
            className="bg-sky-400 font-bold text-slate-950 hover:bg-sky-300"
          >
            Enter Coolerup Kids
          </Button>
        </div>
      </div>

      {/* Age Group Selection */}
      <section className="rounded-2xl border border-white/15 bg-card p-4">
        <h3 className="text-base font-bold">Age Group</h3>
        <p className="mt-0.5 text-xs text-white/70">
          Filter approved kid-safe videos to fit your child&apos;s age level.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {KID_AGE_GROUPS.map((group) => {
            const active = controls.ageGroup === group.id;
            return (
              <button
                key={group.id}
                type="button"
                aria-pressed={active}
                onClick={() => void handleSelectAgeGroup(group.id)}
                className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                  active
                    ? "border-sky-400 bg-sky-500/20 text-white"
                    : "border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="font-bold">{group.label}</span>
                  {active && <Check className="h-4 w-4 text-sky-300" />}
                </div>
                <span className="mt-0.5 text-xs font-semibold text-sky-300">{group.ages}</span>
                <span className="mt-1 text-xs text-white/65">{group.description}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Time Limit */}
      <section className="rounded-2xl border border-white/15 bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold">
              <Clock className="h-4 w-4 text-amber-300" />
              Kids Mode Time Limit
            </h3>
            <p className="mt-0.5 text-xs text-white/70">
              Locks Kids Mode playback when the timer finishes until a parent enters their PIN.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-white/80">
            <span>Watched: {elapsedMinutes}m</span>
            {elapsedSeconds > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  resetKidsSessionTimer();
                  toast.success("Kids Mode timer reset");
                }}
                className="h-7 border-white/25 text-xs text-white"
              >
                Reset
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {KID_TIME_LIMIT_OPTIONS.map((opt) => {
            const active = controls.timeLimitMinutes === opt.minutes;
            return (
              <button
                key={opt.label}
                type="button"
                aria-pressed={active}
                onClick={() => void handleSelectTimeLimit(opt.minutes)}
                className={`min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "border-amber-300 bg-amber-300 text-slate-950"
                    : "border-white/20 bg-white/5 text-white hover:bg-white/10"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Kids Mode Watch History ONLY */}
      <section className="rounded-2xl border border-white/15 bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold">
              <History className="h-4 w-4 text-emerald-300" />
              Kids Mode Watch History
            </h3>
            <p className="mt-0.5 text-xs text-white/70">
              Shows videos watched inside Coolerup Kids only (separate from the main app).
            </p>
          </div>
          {watchHistory.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void clearKidWatchHistory(auth.user?.id);
                toast.success("Kids watch history cleared");
              }}
              className="border-white/25 text-xs text-white"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Clear Kids History
            </Button>
          )}
        </div>

        {watchHistory.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-white/15 px-3 py-5 text-center text-xs text-white/60">
            No videos watched in Coolerup Kids yet.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {watchHistory.map((item) => {
              const videoBlocked = controls.blockedVideoIds.includes(item.videoId);
              const creatorBlocked = controls.blockedCreators.includes(
                normaliseHandle(item.creatorUsername),
              );
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">{item.caption}</p>
                    <p className="text-xs text-white/65">
                      @{item.creatorUsername} · {formatWatchedWhen(item.watchedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={videoBlocked}
                      onClick={() => void handleBlockVideo(item.videoId)}
                      className="h-8 border-white/20 text-xs text-white"
                    >
                      {videoBlocked ? "Video blocked" : "Block video"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={creatorBlocked}
                      onClick={() => void handleBlockCreator(item.creatorUsername)}
                      className="h-8 border-white/20 text-xs text-white"
                    >
                      {creatorBlocked ? "Creator blocked" : "Block creator"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Block Specific Videos / Creators */}
      <section className="rounded-2xl border border-white/15 bg-card p-4">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <Ban className="h-4 w-4 text-rose-400" />
          Blocked Creators &amp; Videos in Kids Mode
        </h3>
        <p className="mt-0.5 text-xs text-white/70">
          Block specific creators or video IDs so they never play in Coolerup Kids.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex gap-2">
            <Input
              value={creatorInput}
              onChange={(e) => setCreatorInput(e.target.value)}
              placeholder="@creator handle"
              aria-label="Creator handle to block in Kids Mode"
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              onClick={() => void handleBlockCreator(creatorInput)}
              variant="secondary"
            >
              Block
            </Button>
          </div>
          <div className="flex gap-2">
            <Input
              value={videoIdInput}
              onChange={(e) => setVideoIdInput(e.target.value)}
              placeholder="Video ID to block"
              aria-label="Video ID to block in Kids Mode"
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              onClick={() => void handleBlockVideo(videoIdInput)}
              variant="secondary"
            >
              Block
            </Button>
          </div>
        </div>

        {(controls.blockedCreators.length > 0 || controls.blockedVideoIds.length > 0) && (
          <div className="mt-3 space-y-2">
            {controls.blockedCreators.map((handle) => (
              <div
                key={`creator-${handle}`}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm"
              >
                <span>Creator: @{handle}</span>
                <button
                  type="button"
                  onClick={() => void handleUnblockCreator(handle)}
                  className="text-xs font-bold text-sky-300 hover:underline"
                >
                  Unblock
                </button>
              </div>
            ))}
            {controls.blockedVideoIds.map((vidId) => (
              <div
                key={`vid-${vidId}`}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm"
              >
                <span className="truncate font-mono text-xs">Video ID: {vidId}</span>
                <button
                  type="button"
                  onClick={() => void handleUnblockVideo(vidId)}
                  className="text-xs font-bold text-sky-300 hover:underline"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Change Parent PIN */}
      <section className="rounded-2xl border border-white/15 bg-card p-4">
        <h3 className="flex items-center gap-2 text-base font-bold">
          <KeyRound className="h-4 w-4 text-sky-300" />
          Change Parent PIN
        </h3>
        <form onSubmit={(e) => void handleChangePin(e)} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Input
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="Current PIN"
            aria-label="Current Parent PIN"
            value={currentPinInput}
            onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
          <Input
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="New 4-digit PIN"
            aria-label="New 4-digit Parent PIN"
            value={nextPinInput}
            onChange={(e) => setNextPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
          <Button type="submit" variant="secondary">
            Update PIN
          </Button>
        </form>
      </section>
    </div>
  );
}
