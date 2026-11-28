import { supabase } from "@/integrations/supabase/client";
import type { User } from "@supabase/supabase-js";

/**
 * Connected Accounts — Settings > Connected Accounts.
 *
 * Every link is stored on the ACCOUNT (keyed by `user_id`), never on the
 * device, so signing in on a new iPhone / Samsung shows the same connected
 * accounts. Nothing here stores passwords, secrets or tokens: OAuth providers
 * are linked through Supabase identities, and handle-based providers store
 * only the public @username.
 */

export type ConnectedProviderId =
  | "google"
  | "apple"
  | "facebook"
  | "instagram"
  | "tiktok"
  | "x"
  | "email"
  | "phone";

/**
 * How a provider is connected:
 *  - "oauth"  → real Supabase identity link, doubles as a login method
 *  - "email"  → verified email on the auth user, doubles as a login method
 *  - "phone"  → verified phone on the auth user, doubles as a login method
 *  - "handle" → public @username saved to the account (find-friends only)
 */
export type ProviderKind = "oauth" | "email" | "phone" | "handle";

export type ProviderDef = {
  id: ConnectedProviderId;
  name: string;
  kind: ProviderKind;
  /** Supabase OAuth provider name, when kind === "oauth". */
  oauthProvider?: "google" | "apple" | "facebook" | "twitter";
  /** Copy shown inside the expanded "connected" panel. */
  blurb: string;
};

export const CONNECTED_PROVIDERS: ProviderDef[] = [
  {
    id: "google",
    name: "Google",
    kind: "oauth",
    oauthProvider: "google",
    blurb: "Sign in to Coolerup with your Google account.",
  },
  {
    id: "apple",
    name: "Apple",
    kind: "oauth",
    oauthProvider: "apple",
    blurb: "Sign in to Coolerup with your Apple ID.",
  },
  {
    id: "facebook",
    name: "Facebook",
    kind: "oauth",
    oauthProvider: "facebook",
    blurb: "Sign in to Coolerup with Facebook and find friends.",
  },
  {
    id: "instagram",
    name: "Instagram",
    kind: "handle",
    blurb: "Link your Instagram so friends can find you on Coolerup.",
  },
  {
    id: "tiktok",
    name: "TikTok",
    kind: "handle",
    blurb: "Link your TikTok so friends can find you on Coolerup.",
  },
  {
    id: "x",
    name: "X",
    kind: "handle",
    blurb: "Link your X account so friends can find you on Coolerup.",
  },
  {
    id: "email",
    name: "Email",
    kind: "email",
    blurb: "Sign in to Coolerup with this email and a code.",
  },
  {
    id: "phone",
    name: "Phone Number",
    kind: "phone",
    blurb: "Sign in to Coolerup with this number and an SMS code.",
  },
];

export function providerDef(id: ConnectedProviderId): ProviderDef {
  return CONNECTED_PROVIDERS.find((p) => p.id === id) ?? CONNECTED_PROVIDERS[0]!;
}

/** Providers that can actually get you back into the account. */
export function isLoginMethod(id: ConnectedProviderId): boolean {
  const kind = providerDef(id).kind;
  return kind === "oauth" || kind === "email" || kind === "phone";
}

export type ConnectedAccount = {
  provider: ConnectedProviderId;
  /** Email address, phone number or @handle shown under the name. */
  identifier: string | null;
  connectedAt: string | null;
};

export const LAST_LOGIN_METHOD_MESSAGE =
  "You need at least 1 login method to keep your account";

/** Loose client typing so this file compiles before the table is generated. */
const db = supabase as unknown as {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        val: string,
      ) => Promise<{ data: Record<string, unknown>[] | null; error: { message?: string; code?: string } | null }>;
    };
    upsert: (
      values: Record<string, unknown> | Record<string, unknown>[],
      opts?: { onConflict?: string },
    ) => Promise<{ error: { message?: string; code?: string } | null }>;
    delete: () => {
      eq: (
        col: string,
        val: string,
      ) => {
        eq: (
          col2: string,
          val2: string,
        ) => Promise<{ error: { message?: string; code?: string } | null }>;
      };
    };
  };
};

function isMissingTable(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const msg = String(error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

function providerFromIdentity(provider: string): ConnectedProviderId | null {
  switch (provider) {
    case "google":
      return "google";
    case "apple":
      return "apple";
    case "facebook":
      return "facebook";
    case "twitter":
      return "x";
    case "email":
      return "email";
    case "phone":
      return "phone";
    default:
      return null;
  }
}

/** Rows we can derive straight from the signed-in auth user (always accurate). */
function accountsFromAuthUser(user: User | null): ConnectedAccount[] {
  if (!user) return [];
  const out: ConnectedAccount[] = [];

  for (const identity of user.identities ?? []) {
    const provider = providerFromIdentity(identity.provider);
    if (!provider) continue;
    const data = (identity.identity_data ?? {}) as Record<string, unknown>;
    const identifier =
      (typeof data["email"] === "string" && (data["email"] as string)) ||
      (typeof data["phone"] === "string" && (data["phone"] as string)) ||
      (typeof data["preferred_username"] === "string" &&
        `@${data["preferred_username"] as string}`) ||
      null;
    out.push({ provider, identifier, connectedAt: identity.created_at ?? null });
  }

  // Email / phone can also exist without a dedicated identity row.
  if (user.email && !out.some((a) => a.provider === "email")) {
    out.push({ provider: "email", identifier: user.email, connectedAt: user.created_at ?? null });
  }
  if (user.phone && !out.some((a) => a.provider === "phone")) {
    out.push({ provider: "phone", identifier: user.phone, connectedAt: user.created_at ?? null });
  }

  return out;
}

/**
 * Load every connected account for this user.
 * Auth identities win (they are the real login links); handle-based providers
 * come from the `connected_accounts` table.
 */
export async function fetchConnectedAccounts(user: User | null): Promise<ConnectedAccount[]> {
  const fromAuth = accountsFromAuthUser(user);
  if (!user) return fromAuth;

  const merged = new Map<ConnectedProviderId, ConnectedAccount>();
  for (const account of fromAuth) merged.set(account.provider, account);

  const { data, error } = await db
    .from("connected_accounts")
    .select("provider, identifier, connected_at")
    .eq("user_id", user.id);

  if (!error && Array.isArray(data)) {
    for (const row of data) {
      const provider = String(row["provider"] ?? "") as ConnectedProviderId;
      if (!CONNECTED_PROVIDERS.some((p) => p.id === provider)) continue;
      const existing = merged.get(provider);
      merged.set(provider, {
        provider,
        identifier: (row["identifier"] as string | null) ?? existing?.identifier ?? null,
        connectedAt: (row["connected_at"] as string | null) ?? existing?.connectedAt ?? null,
      });
    }
  } else if (error && !isMissingTable(error)) {
    console.warn("connected_accounts load failed", error.message);
  }

  return [...merged.values()];
}

/** Persist a handle-based link (Instagram / TikTok / X) to the account. */
export async function saveHandleAccount(
  userId: string,
  provider: ConnectedProviderId,
  identifier: string,
): Promise<{ ok: boolean; message?: string }> {
  const clean = identifier.trim().replace(/^@+/, "");
  if (!clean) return { ok: false, message: "Enter a username first." };

  const { error } = await db.from("connected_accounts").upsert(
    {
      user_id: userId,
      provider,
      identifier: `@${clean}`,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "user_id,provider" },
  );

  if (error) {
    if (isMissingTable(error)) {
      return { ok: false, message: "Connected Accounts is not set up on this server yet." };
    }
    return { ok: false, message: error.message ?? "Could not save that account." };
  }
  return { ok: true };
}

/** Remove a link. Caller must enforce the "keep 1 login method" rule first. */
export async function removeConnectedAccount(
  userId: string,
  provider: ConnectedProviderId,
): Promise<{ ok: boolean; message?: string }> {
  const { error } = await db.from("connected_accounts").delete().eq("user_id", userId).eq("provider", provider);
  if (error && !isMissingTable(error)) {
    return { ok: false, message: error.message ?? "Could not disconnect that account." };
  }
  return { ok: true };
}

/**
 * True when disconnecting `provider` would leave the user with no way back in.
 * Handle-based providers never count as a login method.
 */
export function wouldLockOut(accounts: ConnectedAccount[], provider: ConnectedProviderId): boolean {
  const loginMethods = accounts.filter((a) => isLoginMethod(a.provider));
  if (!isLoginMethod(provider)) return false;
  return loginMethods.length <= 1 && loginMethods.some((a) => a.provider === provider);
}

/** Start a real OAuth link for Google / Apple / Facebook. */
export async function linkOAuthProvider(
  provider: "google" | "apple" | "facebook",
): Promise<{ ok: boolean; message?: string }> {
  try {
    const { error } = await supabase.auth.linkIdentity({
      provider,
      options: { redirectTo: `${window.location.origin}/settings` },
    });
    if (error) {
      const msg = (error.message || "").toLowerCase();
      if (msg.includes("not enabled") || msg.includes("provider") || msg.includes("disabled")) {
        return {
          ok: false,
          message: `${provider} sign-in isn't enabled for this app yet.`,
        };
      }
      if (msg.includes("manual linking") || msg.includes("not supported")) {
        return { ok: false, message: "Account linking isn't enabled on the server yet." };
      }
      return { ok: false, message: error.message };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Could not connect." };
  }
}
