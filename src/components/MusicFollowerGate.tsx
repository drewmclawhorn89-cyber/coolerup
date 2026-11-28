import { ArrowLeft, Lock, Music2 } from "lucide-react";
import { MUSIC_FOLLOWER_REQUIREMENT } from "@/lib/musicAccess";

type MusicFollowerGateProps = {
  followers: number;
  remaining: number;
  signedIn: boolean;
  onBack: () => void;
  onSignIn: () => void;
  onViewProfile: () => void;
};

/**
 * Locked state for the Music tab. Shown until the signed-in account has
 * MUSIC_FOLLOWER_REQUIREMENT followers (the owner is never locked out).
 * Nothing is hidden destructively — the tab simply unlocks on its own once
 * the follower count reaches the requirement.
 */
export function MusicFollowerGate({
  followers,
  remaining,
  signedIn,
  onBack,
  onSignIn,
  onViewProfile,
}: MusicFollowerGateProps) {
  const progress = Math.max(
    0,
    Math.min(100, Math.round((followers / MUSIC_FOLLOWER_REQUIREMENT) * 100)),
  );

  return (
    <div
      className="min-h-dvh bg-background pb-[calc(4rem+env(safe-area-inset-bottom))]"
      data-testid="music-follower-gate"
    >
      <div className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="flex items-center gap-1.5 text-lg font-black tracking-tight">
            <Music2 className="h-5 w-5 text-primary" /> Music
          </h1>
        </div>
      </div>

      <div className="mx-auto flex max-w-md flex-col items-center px-6 pt-16 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/15">
          <Lock className="h-9 w-9 text-white/80" aria-hidden="true" />
        </div>

        <h2 className="mt-6 text-[22px] font-black leading-tight tracking-tight">
          You need 10 followers to use Music
        </h2>

        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {signedIn ? (
            <>
              You have {followers} {followers === 1 ? "follower" : "followers"} —{" "}
              {remaining} more to unlock the Music tab.
            </>
          ) : (
            <>Sign in to check your followers and unlock the Music tab.</>
          )}
        </p>

        {signedIn && (
          <div className="mt-6 w-full">
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={MUSIC_FOLLOWER_REQUIREMENT}
              aria-valuenow={followers}
              aria-label="Followers towards Music unlock"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] font-semibold text-muted-foreground">
              {followers} / {MUSIC_FOLLOWER_REQUIREMENT} followers
            </p>
          </div>
        )}

        <div className="mt-8 flex w-full flex-col gap-2">
          {signedIn ? (
            <button
              type="button"
              onClick={onViewProfile}
              className="h-11 w-full rounded-full border border-white/25 bg-transparent text-sm font-bold text-foreground hover:bg-white/10"
            >
              View my profile
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="h-11 w-full rounded-full border border-white/25 bg-transparent text-sm font-bold text-foreground hover:bg-white/10"
            >
              Sign in
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="h-11 w-full rounded-full bg-transparent text-sm font-semibold text-muted-foreground hover:text-foreground"
          >
            Back to For You
          </button>
        </div>

        <p className="mt-10 text-[11px] leading-relaxed text-muted-foreground/80">
          Music unlocks automatically the moment you reach{" "}
          {MUSIC_FOLLOWER_REQUIREMENT} followers. Your videos, sounds and
          downloads stay exactly where they are.
        </p>
      </div>
    </div>
  );
}
