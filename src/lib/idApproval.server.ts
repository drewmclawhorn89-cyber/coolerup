import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** Shown by server routes when an account without an approved ID calls them. */
export const ID_APPROVAL_REQUIRED_MESSAGE =
  "Your ID must be approved before you can use Coolerup.";

/**
 * Whether an account may use the app: an admin approved its ID, or it is an
 * admin or a labeled bot. Fails closed, so a failed lookup is not an approval.
 */
export async function isIdApproved(userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("account_id_approved", { _uid: userId });
  return !error && data === true;
}
