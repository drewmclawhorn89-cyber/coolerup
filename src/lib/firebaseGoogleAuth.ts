import { GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { supabase } from "@/integrations/supabase/client";
import { auth } from "@/lib/firebase";

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/**
 * Sign in through Firebase's Google popup, then use Google's identity token to
 * establish the Coolerup Cloud session. Firebase never becomes a second account
 * or content database for the app.
 */
export async function signInWithFirebaseGoogle(): Promise<{ error: Error | null }> {
  let firebaseSignedIn = false;
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const result = await signInWithPopup(auth, provider);
    firebaseSignedIn = true;

    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.idToken) {
      await signOut(auth).catch(() => undefined);
      return {
        error: new Error(
          "Google sign-in did not return the identity token Coolerup needs. Please try again.",
        ),
      };
    }

    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: credential.idToken,
      ...(credential.accessToken ? { access_token: credential.accessToken } : {}),
    });
    if (error || !data.session) {
      await signOut(auth).catch(() => undefined);
      return {
        error: error ?? new Error("Coolerup could not complete Google sign-in. Please try again."),
      };
    }

    return { error: null };
  } catch (error) {
    if (firebaseSignedIn) await signOut(auth).catch(() => undefined);
    return { error: asError(error) };
  }
}
