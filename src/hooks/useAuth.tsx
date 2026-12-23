import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  clearAccountSubscriptionCache,
  refreshAccountSubscription,
} from "@/lib/accountSubscriptions";
import { refreshLifetime } from "@/lib/subscription";
import { syncTrialsFromAccount } from "@/lib/trial";
import { clearAgeVerificationCache, fetchAgeVerification } from "@/lib/ageVerification";
import { clearCountryTestModeCache } from "@/lib/countryTestMode";
import { useOptionalFirebase } from "@/lib/firebaseProvider";
import { fetchFirebaseUserProfile } from "@/lib/firebaseData";
import { toast } from "sonner";

export type Profile = {
  id: string;
  handle: string;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
  cover_url?: string | null;
  cover_hidden?: boolean | null;
  cover_deleted_at?: string | null;
  links?: Record<string, string> | null;
  /** Whether the user's liked videos are visible on their profile. */
  show_liked?: boolean | null;
  /** Visibility of individual sections on the profile, independent of feed visibility. */
  profile_visibility?: unknown;
  /** Whether the account requires follow approval to see videos/lists. */
  is_private?: boolean | null;
  /** Whether anyone (even non-followers on private accounts) can DM this user. */
  allow_messages_from_everyone?: boolean | null;
  /** Onboarding fields — nullable so pre-onboarding accounts keep working. */
  username?: string | null;
  birthday?: string | null;
  onboarding_complete?: boolean | null;
};

export type OnboardingStatus = {
  /** Profile row is loaded (or confirmed missing). */
  ready: boolean;
  complete: boolean;
  needsOnboarding: boolean;
  /** Account was created moments ago, so send it straight to /onboarding. */
  isNewUser: boolean;
  username: string | null;
  birthday: string | null;
};

/** How long after signup we treat an account as "new" and force onboarding. */
const NEW_USER_WINDOW_MS = 30 * 60 * 1000;

const PROFILE_EVENT = "loop-profile-changed";
/** Tell every screen to reload the signed-in profile (after editing it). */
export const refreshProfile = () => window.dispatchEvent(new Event(PROFILE_EVENT));

export const OPEN_AUTH_EVENT = "loop-open-auth";
/** Open the sign-in dialog (Phone | Email | Google), mounted once in the root route. */
export const openAuthDialog = () => window.dispatchEvent(new Event(OPEN_AUTH_EVENT));

export type AuthValue = {
  user: User | null;
  ready: boolean;
  name: string | null;
  handle: string | null;
  avatar: string | null;
  profile: Profile | null;
  isAdmin: boolean;
  onboarding: OnboardingStatus;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
};

function useAuthState(): AuthValue {
  const firebase = useOptionalFirebase();
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [resolvedAvatar, setResolvedAvatar] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_e, session) => {
      setSupabaseUser(session?.user ?? null);
      setSupabaseReady(true);
    });
    supabase.auth
      .getSession()
      .then(({ data }) => {
        setSupabaseUser(data.session?.user ?? null);
        setSupabaseReady(true);
      })
      .catch(() => {
        setSupabaseUser(null);
        setSupabaseReady(true);
      });
    const bump = () => setVersion((v) => v + 1);
    window.addEventListener(PROFILE_EVENT, bump);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener(PROFILE_EVENT, bump);
    };
  }, []);

  const fbUser = firebase?.firebaseUser ?? null;
  const fbUid = fbUser?.uid ?? null;
  const fbEmail = fbUser?.email ?? null;
  const fbDisplayName = fbUser?.displayName ?? null;
  const fbPhotoUrl = fbUser?.photoURL ?? null;
  const fbPhone = fbUser?.phoneNumber ?? null;
  const fbCreatedAt = fbUser?.metadata?.creationTime ?? null;
  const fbLastSignInAt = fbUser?.metadata?.lastSignInTime ?? null;

  const bridgedFirebaseUser = useMemo<User | null>(() => {
    if (supabaseUser || !fbUid) return null;
    const nowIso = new Date().toISOString();
    return {
      id: fbUid,
      app_metadata: { provider: "google", providers: ["google"] },
      user_metadata: {
        full_name: fbDisplayName ?? undefined,
        name: fbDisplayName ?? undefined,
        avatar_url: fbPhotoUrl ?? undefined,
      },
      aud: "authenticated",
      created_at: fbCreatedAt ?? nowIso,
      email: fbEmail ?? undefined,
      phone: fbPhone ?? undefined,
      identities: [
        {
          id: fbUid,
          user_id: fbUid,
          identity_data: { email: fbEmail, name: fbDisplayName },
          provider: "google",
          created_at: fbCreatedAt ?? nowIso,
          last_sign_in_at: fbLastSignInAt ?? nowIso,
          updated_at: nowIso,
        },
      ],
    } as unknown as User;
  }, [
    supabaseUser,
    fbUid,
    fbEmail,
    fbDisplayName,
    fbPhotoUrl,
    fbPhone,
    fbCreatedAt,
    fbLastSignInAt,
  ]);

  const user = supabaseUser ?? bridgedFirebaseUser;
  const ready = supabaseReady && (firebase ? firebase.authReady : true);

  const googleName: string | null =
    user?.user_metadata?.["full_name"] ||
    user?.user_metadata?.["name"] ||
    user?.email?.split("@")[0] ||
    null;
  const derivedHandle = googleName
    ? googleName
        .toLowerCase()
        .replace(/[^a-z0-9._]/g, "")
        .slice(0, 40) || "user"
    : user?.phone
      ? `user${user.phone.replace(/\D/g, "").slice(-4)}`
      : null;

  // Load (or create on first sign-in) this account's profile. Edited values are never overwritten.
  useEffect(() => {
    if (!user) {
      clearAgeVerificationCache();
      clearCountryTestModeCache();
      setProfile(null);
      setIsAdmin(false);
      setResolvedAvatar(null);
      setProfileLoaded(false);
      return;
    }

    if (!supabaseUser && fbUser) {
      let alive = true;
      setProfileLoaded(false);
      (async () => {
        const fbProfile = await fetchFirebaseUserProfile(fbUser.uid).catch(() => null);
        if (!alive) return;
        const handleForFirebase = derivedHandle || "user";
        const displayName =
          fbProfile?.displayName || googleName || fbUser.email?.split("@")[0] || "User";
        const photoUrl = fbProfile?.photoUrl || fbUser.photoURL || null;
        const admin = Boolean(
          (fbUser.emailVerified && fbUser.email === "drewmclawhorn89@gmail.com") ||
          fbProfile?.role === "admin",
        );
        setProfile({
          id: fbUser.uid,
          handle: handleForFirebase,
          display_name: displayName,
          bio: null,
          avatar_url: photoUrl,
          username: handleForFirebase,
          birthday: null,
          onboarding_complete: true,
        });
        setResolvedAvatar(photoUrl);
        setIsAdmin(admin);
      })()
        .catch(() => {
          if (!alive) return;
          setProfile(null);
          setResolvedAvatar(null);
          setIsAdmin(false);
        })
        .finally(() => {
          if (alive) setProfileLoaded(true);
        });
      return () => {
        alive = false;
      };
    }

    void fetchAgeVerification();
    let alive = true;
    setProfileLoaded(false);
    (async () => {
      try {
        // `my_profile()` is a SECURITY DEFINER function that returns the caller's
        // own row, including the private columns (birthday, venmo_handle) that are
        // no longer granted to clients on the table itself.
        const readMine = async (): Promise<Profile | null> => {
          const { data } = await supabase.rpc("my_profile");
          const rows = (data ?? []) as unknown as Profile[];
          return Array.isArray(rows) ? (rows[0] ?? null) : ((rows as unknown as Profile) ?? null);
        };

        let row = await readMine();
        if (!row && derivedHandle) {
          const initialAvatar =
            typeof user.user_metadata?.["avatar_url"] === "string"
              ? user.user_metadata["avatar_url"]
              : null;
          let res = await supabase
            .from("profiles")
            .insert({
              id: user.id,
              handle: derivedHandle,
              display_name: googleName,
              avatar_url: initialAvatar,
            })
            .select("id")
            .single();
          if (res.error?.code === "23505" && !googleName) {
            res = await supabase
              .from("profiles")
              .insert({
                id: user.id,
                handle: `${derivedHandle}_${user.id.slice(0, 4)}`,
                display_name: googleName,
                avatar_url: initialAvatar,
              })
              .select("id")
              .single();
          }
          if (res.error?.code === "23505") {
            toast.error(`@${derivedHandle} is taken — pick a username in Settings`);
          }
          row = res.error ? null : await readMine();
        }
        const { data: role } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id)
          .eq("role", "admin")
          .maybeSingle();
        let admin = !!role;
        if (!admin && typeof supabase.rpc === "function") {
          try {
            const { data: adminRpc } = await supabase.rpc("am_i_admin");
            admin = adminRpc === true;
          } catch {
            admin = false;
          }
        }
        let avatarUrl: string | null = null;
        if (row?.avatar_url?.startsWith("avatars:")) {
          const { data: signed } = await supabase.storage
            .from("avatars")
            .createSignedUrl(row.avatar_url.slice("avatars:".length), 60 * 60 * 6);
          avatarUrl = signed?.signedUrl ?? null;
        } else {
          avatarUrl = row?.avatar_url ?? null;
        }
        if (!alive) return;
        setProfile(row);
        setResolvedAvatar(avatarUrl);
        setIsAdmin(admin);
        if (row?.handle) {
          syncTrialsFromAccount(row.handle, user.user_metadata as Record<string, unknown> | null);
          void refreshAccountSubscription(row.handle);
          void refreshLifetime(row.handle);
          void import("@/lib/accountSettings").then((m) => m.hydrateAccountSettings(user.id));
        }
      } catch {
        if (!alive) return;
        setProfile(null);
        setResolvedAvatar(null);
        setIsAdmin(false);
      } finally {
        if (alive) setProfileLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user, supabaseUser, fbUser, derivedHandle, googleName, version]);

  const handle = profile?.handle ?? null;
  const name: string | null = profile?.display_name || googleName;
  const avatar: string | null = resolvedAvatar || user?.user_metadata?.["avatar_url"] || null;

  // Onboarding is derived from the profile row so it updates the moment the
  // user finishes /onboarding (refreshProfile bumps `version`).
  const isFirebaseOnlySession = Boolean(!supabaseUser && fbUser);
  const onboarding = useMemo<OnboardingStatus>(() => {
    const complete = isFirebaseOnlySession
      ? !!profile?.username && profile.onboarding_complete === true
      : !!profile?.username && !!profile?.birthday && profile.onboarding_complete === true;
    const createdMs = user?.created_at ? new Date(user.created_at).getTime() : 0;
    const isNewUser = !!user && createdMs > 0 && Date.now() - createdMs < NEW_USER_WINDOW_MS;
    return {
      ready: !!user && profileLoaded,
      complete,
      needsOnboarding: !!user && profileLoaded && !complete,
      isNewUser,
      username: profile?.username ?? null,
      birthday: profile?.birthday ?? null,
    };
  }, [user, profile, profileLoaded, isFirebaseOnlySession]);

  const signIn = async () => {
    openAuthDialog();
  };
  const signOut = async () => {
    // Clear the on-screen subscription immediately: the next account must not
    // inherit the plan shown for this one.
    clearAccountSubscriptionCache();
    clearAgeVerificationCache();
    clearCountryTestModeCache();
    await Promise.all([
      supabase.auth.signOut().catch(() => undefined),
      firebase?.firebaseUser ? firebase.signOut().catch(() => undefined) : Promise.resolve(),
    ]);
  };

  return useMemo(
    () => ({ user, ready, name, handle, avatar, profile, isAdmin, onboarding, signIn, signOut }),
    [user, ready, name, handle, avatar, profile, isAdmin, onboarding],
  );
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const value = useAuthState();
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Read the single shared auth session. Must be used inside <AuthProvider>. */
export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx;
}

/** Optional auth reader for components that may also mount in standalone tests without AuthProvider. */
export function useOptionalAuth(): AuthValue | null {
  return useContext(AuthContext);
}
