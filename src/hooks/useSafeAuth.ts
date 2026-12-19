import * as authMod from "@/hooks/useAuth";

type SafeAuthValue = ReturnType<typeof authMod.useAuth>;

function readOptionalHook(): (() => SafeAuthValue | null) | null {
  try {
    return typeof authMod.useOptionalAuth === "function" ? authMod.useOptionalAuth : null;
  } catch {
    return null;
  }
}

function readRequiredHook(): (() => SafeAuthValue) | null {
  try {
    return typeof authMod.useAuth === "function" ? authMod.useAuth : null;
  } catch {
    return null;
  }
}

/**
 * Safely reads AuthContext when inside `<AuthProvider>`, returning `null` when
 * rendered outside `<AuthProvider>` or under partial Vitest `@/hooks/useAuth`
 * mocks that omit `useOptionalAuth` or `useAuth`.
 */
export function useSafeOptionalAuth(): SafeAuthValue | null {
  const optHook = readOptionalHook();
  if (optHook) {
    return optHook();
  }
  const reqHook = readRequiredHook();
  if (reqHook) {
    try {
      return reqHook();
    } catch {
      return null;
    }
  }
  return null;
}
