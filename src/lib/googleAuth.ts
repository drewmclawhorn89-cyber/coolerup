import { lovable } from "@/integrations/lovable/index";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Use the managed helper for both browser redirects and preview popups. */
export async function signInWithCoolerupGoogle(
  redirectTo?: string,
): Promise<{ error: Error | null }> {
  const targetRedirect =
    redirectTo || (typeof window !== "undefined" ? window.location.origin : undefined);

  if (!targetRedirect) {
    return { error: new Error("Google sign-in needs a redirect target") };
  }

  try {
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: targetRedirect,
    });
    if (result.error) {
      return { error: asError(result.error) };
    }
    return { error: null };
  } catch (error) {
    return { error: asError(error) };
  }
}
