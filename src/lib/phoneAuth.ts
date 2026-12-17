import { supabase } from "@/integrations/supabase/client";

export type PhoneConfirmation = { phone: string };
type PhoneError = { message: string; code?: string | undefined };

/** SMS verification must establish the same session used by posts and messages. */
export async function sendPhoneCode(phone: string): Promise<{
  confirmation?: PhoneConfirmation;
  error?: PhoneError;
}> {
  try {
    const { error } = await supabase.auth.signInWithOtp({ phone });
    return error ? { error } : { confirmation: { phone } };
  } catch {
    return { error: { message: "Couldn't connect to phone sign-in. Please try again." } };
  }
}

export async function confirmPhoneCode(confirmation: PhoneConfirmation, token: string) {
  try {
    const { data, error } = await supabase.auth.verifyOtp({
      phone: confirmation.phone,
      token,
      type: "sms",
    });
    if (error) return { user: null, error };
    if (!data.session || !data.user) {
      return { user: null, error: { message: "Sign-in wasn't completed. Please request a new code." } as PhoneError };
    }
    return { user: data.user, error: null };
  } catch {
    return { user: null, error: { message: "Couldn't verify the code. Please try again." } as PhoneError };
  }
}