import { supabase } from "@/integrations/supabase/client";

/**
 * Per-video privacy ("Private") for short-form and long-form posts.
 *
 * A private row is meant for the creator's eyes only. The database enforces
 * that with a restrictive select policy (see
 * `supabase/migrations/20261333000000_video_privacy.sql`), but the app also
 * filters client-side:
 *
 *   * the app keeps working on a database where the migration has not been run
 *     yet (the flag is simply absent, so nothing is hidden), and
 *   * a feed page never renders a card the viewer is not allowed to open.
 *
 * Private is independent of the account-wide `profiles.is_private` switch:
 * turning a single video private never changes the account, and a private
 * account can still have public videos.
 */

export const PRIVATE_COLUMN = "is_private";

type PrivateRow = {
  is_private?: boolean | null;
  user_id?: string | null;
};

/** True when the creator marked this row Private. */
export function isPrivateVideo(row: PrivateRow | null | undefined): boolean {
  return row?.is_private === true;
}

/**
 * Should this row be shown to `viewerId`?
 *
 * Public rows are visible to everyone (including signed-out visitors). A
 * private row is visible only to the account that owns it.
 */
export function canViewVideo(
  row: PrivateRow | null | undefined,
  viewerId: string | null | undefined,
): boolean {
  if (!row) return false;
  if (!isPrivateVideo(row)) return true;
  if (!viewerId) return false;
  return Boolean(row.user_id && row.user_id === viewerId);
}

/**
 * PostgREST `or` predicate for a list query: public rows plus the viewer's own
 * private rows. UUIDs are safe inside an `or` expression (no commas/parens).
 */
export function privacyOrFilter(viewerId?: string | null): string {
  const base = `${PRIVATE_COLUMN}.eq.false,${PRIVATE_COLUMN}.is.null`;
  return viewerId ? `${base},user_id.eq.${viewerId}` : base;
}

/**
 * True when PostgREST is complaining that `is_private` does not exist yet,
 * which means the privacy migration has not been run. Callers can retry
 * without the filter instead of breaking the page.
 */
export function missingPrivateColumn(
  error: { message?: string; details?: string } | null,
): boolean {
  if (!error) return false;
  const text = `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();
  return text.includes(PRIVATE_COLUMN);
}

/**
 * Apply the privacy `or` filter to a PostgREST query when the builder supports
 * it. Lightweight test doubles and older clients may not expose `.or`, so a
 * missing method simply leaves the query unfiltered (the RLS policy is still
 * the authoritative gate).
 */
export function applyPrivacyFilter<T>(query: T, viewerId?: string | null): T {
  const builder = query as unknown as { or?: (filter: string) => T };
  if (typeof builder?.or !== "function") return query;
  return builder.or(privacyOrFilter(viewerId));
}

/** Cached viewer id, so a feed page does not re-read the session per card. */
let viewerPromise: Promise<string | null> | null = null;

export function currentViewerId(): Promise<string | null> {
  if (!viewerPromise) {
    // Tests and pre-auth renders can hand us a client without an auth helper,
    // so treat "no session" as "anonymous viewer" instead of throwing.
    const auth = supabase?.auth as
      | {
          getSession?: () => Promise<{
            data?: { session?: { user?: { id?: string } | null } | null };
          }>;
          getUser?: () => Promise<{ data?: { user?: { id?: string } | null } }>;
        }
      | undefined;
    if (typeof auth?.getSession === "function") {
      viewerPromise = auth
        .getSession()
        .then(({ data }) => data?.session?.user?.id ?? null)
        .catch(() => null);
    } else if (typeof auth?.getUser === "function") {
      viewerPromise = auth
        .getUser()
        .then(({ data }) => data?.user?.id ?? null)
        .catch(() => null);
    } else {
      viewerPromise = Promise.resolve(null);
    }
  }
  return viewerPromise;
}

/** Forget the cached viewer (call after sign-in/sign-out). */
export function resetVideoPrivacyViewer(): void {
  viewerPromise = null;
}

/**
 * Drop private rows the viewer does not own. Rows without the flag (an
 * un-migrated database) are treated as public, which is the old behaviour.
 */
export async function filterPrivateVideos<T extends PrivateRow>(
  rows: T[],
  viewerId?: string | null,
): Promise<T[]> {
  if (rows.length === 0) return rows;
  if (!rows.some((row) => isPrivateVideo(row))) return rows;
  const viewer = viewerId === undefined ? await currentViewerId() : viewerId;
  return rows.filter((row) => canViewVideo(row, viewer));
}
