import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const VERIFICATION_CATEGORIES = [
  { value: "creator", label: "Creator" },
  { value: "business", label: "Business or organization" },
  { value: "public_figure", label: "Public figure" },
] as const;

export function verificationInputError(evidence: string, explanation: string): string | null {
  try {
    const url = new URL(evidence.trim());
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || evidence.trim().length > 500) {
      return "Add a valid https link to your official website or public profile.";
    }
  } catch {
    return "Add a valid https link to your official website or public profile.";
  }
  if (explanation.trim().length < 20 || explanation.trim().length > 2000) {
    return "Your explanation must be between 20 and 2,000 characters.";
  }
  return null;
}

export const verifiedAccountsOptions = queryOptions({
  queryKey: ["verified-accounts"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("public_verified_accounts");
    if (error) throw error;
    return new Set((data ?? []).map((row) => row.handle.toLowerCase()));
  },
  staleTime: 30_000,
});
/** Handles of clearly labeled bot accounts (public list). */
export const botAccountsOptions = queryOptions({
  queryKey: ["bot-accounts"],
  queryFn: async () => {
    const { data, error } = await supabase.from("bot_accounts").select("handle");
    if (error) throw error;
    return new Set((data ?? []).map((row) => row.handle.toLowerCase()));
  },
  staleTime: 60_000,
});
