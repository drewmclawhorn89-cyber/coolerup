import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { coolerupFollowerCount } from "@/lib/tiktokLink";

/**
 * Music tab access rule: you need 10 followers to use the Music tab.
 *
 * The count comes from `follows` (the same source the profile header uses), so
 * it is account-level and identical on every device. Nothing is cached on the
 * device, and the number refreshes whenever the tab is opened.
 */
export const MUSIC_FOLLOWER_REQUIREMENT = 10;

/** The owner account is never locked out of their own app. */
const OWNER_HANDLE = "drewmclawhorn3";

export type MusicGateState = {
  loading: boolean;
  /** Followers the signed-in account currently has. */
  followers: number;
  /** True when the Music tab is usable. */
  unlocked: boolean;
  /** How many more followers are needed (0 when unlocked). */
  remaining: number;
  /** Signed-out visitors can't use the tab either. */
  signedIn: boolean;
};

function normalizeHandle(handle: string | null | undefined): string {
  return (handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

export function useMusicAccess(): MusicGateState {
  const auth = useAuth();
  const handle = normalizeHandle(auth.handle);
  const [followers, setFollowers] = useState(0);
  const [loading, setLoading] = useState(true);

  const isOwner = handle === OWNER_HANDLE || Boolean(auth.isAdmin);

  useEffect(() => {
    let active = true;

    if (!auth.user || !handle) {
      setFollowers(0);
      setLoading(false);
      return () => {
        active = false;
      };
    }

    setLoading(true);
    void coolerupFollowerCount(handle)
      .then((count) => {
        if (active) setFollowers(count);
      })
      .catch(() => {
        // A failed read must never unlock the tab.
        if (active) setFollowers(0);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [auth.user, handle]);

  const unlocked = isOwner || followers >= MUSIC_FOLLOWER_REQUIREMENT;
  const remaining = unlocked ? 0 : Math.max(0, MUSIC_FOLLOWER_REQUIREMENT - followers);

  return {
    loading,
    followers,
    unlocked,
    remaining,
    signedIn: Boolean(auth.user),
  };
}
