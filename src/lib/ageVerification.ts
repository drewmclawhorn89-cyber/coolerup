/**
 * Coolerup · Real ID verification (browser side)
 *
 * There are TWO separate ID checks, and they are deliberately not the same
 * thing:
 *
 *   1. ACCOUNT check ("account") — proves the person is 16 or older.
 *      It applies in the United Kingdom only. An approval unlocks the app
 *      itself and nothing else: it never unlocks 18+ videos or Coolerup
 *      Dating, and accounts outside the UK are never asked for it.
 *
 *   2. ADULT check ("adult") — proves the person is 18 or older.
 *      It applies everywhere. An approval unlocks 18+ videos and Dating and
 *      nothing else. It never unlocks the account gate.
 *
 * Each check has its own row, its own moderator queue and its own approval, so
 * one decision can never carry the other feature set with it.
 *
 * The Date of Birth on an account is typed in by the user, so it proves
 * nothing; both checks therefore require a moderator-approved government ID
 * photo plus a matching selfie.
 *
 * This module is the only client entry point:
 *   - `useAgeVerification()` reads both of the caller's statuses
 *   - `submitAgeVerification()` uploads the two images and files the request
 *   - `signedAgeDocUrl()` lets the owner (or an admin) preview an upload
 *
 * Status columns are never written from here. The submit RPCs force
 * `pending`, and only the admin review RPCs can approve.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { safeRandomUUID } from "@/lib/browserSafe";
import { syncAccountRegion } from "@/lib/accountRegion.functions";

/** Private bucket. Never public: these are identity documents. */
export const AGE_VERIFY_BUCKET = "age-verification";

/** Max size per image. A phone photo of an ID is well under this. */
export const AGE_DOC_MAX_BYTES = 12 * 1024 * 1024;

/** Accepted image types for both uploads. */
export const AGE_DOC_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

/** Minimum age the ACCOUNT check proves. */
export const ACCOUNT_ID_MIN_AGE = 16;

/** Minimum age the ADULT check proves. */
export const ADULT_ID_MIN_AGE = 18;

export type AgeVerificationStatus = "none" | "pending" | "approved" | "rejected";

/** Which of the two independent checks a surface is talking about. */
export type IdCheckKind = "account" | "adult";

export type AgeVerification = {
  /** 16+ ACCOUNT check: approval grants app access only. */
  status: AgeVerificationStatus;
  documentType: string | null;
  country: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  /** 18+ ADULT check: approval grants 18+ videos and Dating only. */
  adultStatus: AgeVerificationStatus;
  adultSubmittedAt: string | null;
  adultReviewedAt: string | null;
  adultRejectionReason: string | null;
  /** The approved ADULT ID shows the person is 18 or older. */
  isAdult: boolean;
  /** Admins and labeled bot accounts never need an ID check. */
  exempt: boolean;
  /**
   * Whether the 16+ account check applies to this account at all.
   *
   * The check is UK-only, so this is false for everybody outside the UK and
   * true only for accounts confirmed in GB. It never affects adult access.
   */
  idRequired?: boolean;
};

export const ID_TYPES = [
  { value: "drivers_license", label: "Driver's license" },
  { value: "passport", label: "Passport" },
  { value: "state_id", label: "State ID card" },
  { value: "national_id", label: "National ID card" },
] as const;

export type IdType = (typeof ID_TYPES)[number]["value"];

/** Copy shown wherever an 18+ video is locked. */
export const AGE_VERIFY_REQUIRED_MESSAGE = "Verify your ID to watch 18+ videos";

/** Copy shown when the ADULT check is already in the moderator queue. */
export const AGE_VERIFY_PENDING_MESSAGE =
  "Your ID is being reviewed. 18+ videos unlock once it's approved.";

/** Copy shown after the ADULT check is rejected. */
export const AGE_VERIFY_REJECTED_MESSAGE =
  "Your ID check was rejected. Submit a new photo to try again.";

/** Copy shown when the account has no Date of Birth at all. */
export const AGE_DOB_MISSING_MESSAGE = "Add your date of birth in Settings first";

/** Copy shown on the account lock while the 16+ check is missing. */
export const ACCOUNT_VERIFY_REQUIRED_MESSAGE = "Verify your ID to use Coolerup";

/** Copy shown while the 16+ account check waits for a moderator. */
export const ACCOUNT_VERIFY_PENDING_MESSAGE =
  "Your ID is being reviewed. You can use Coolerup as soon as it's approved.";

/** Copy shown after the 16+ account check is rejected. */
export const ACCOUNT_VERIFY_REJECTED_MESSAGE =
  "Your ID was not approved. Send a new one to try again.";

const EMPTY: AgeVerification = {
  status: "none",
  documentType: null,
  country: null,
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
  adultStatus: "none",
  adultSubmittedAt: null,
  adultReviewedAt: null,
  adultRejectionReason: null,
  isAdult: false,
  exempt: false,
  idRequired: false,
};

function normaliseStatus(value: unknown): AgeVerificationStatus {
  return value === "pending" || value === "approved" || value === "rejected" ? value : "none";
}

const AGE_VERIFICATION_TTL_MS = 2 * 60_000;
let cachedAgeVerification: { value: AgeVerification; at: number } | null = null;
let inflightAgeVerification: Promise<AgeVerification> | null = null;

export function clearAgeVerificationCache(): void {
  cachedAgeVerification = null;
  inflightAgeVerification = null;
}

async function withTimeout<T>(
  work: PromiseLike<T> | Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(work),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type RegionResolution = {
  resolved: boolean;
  idRequired: boolean;
};

async function loadAgeVerificationUncached(): Promise<AgeVerification> {
  // The 16+ account check is UK-only. Asking the server also records where the
  // caller was seen, which is the only thing that decides whether the check
  // applies. Only a confirmed GB location (or owner UK test mode) requires the
  // 16+ check; unavailable/unestablished locations must never be treated as UK.
  const regionPromise: Promise<RegionResolution> = (async () => {
    try {
      const res = await withTimeout(syncAccountRegion(), 2500, null);
      if (!res || typeof res.idRequired !== "boolean") {
        return { resolved: false, idRequired: false };
      }
      return { resolved: true, idRequired: res.idRequired };
    } catch {
      return { resolved: false, idRequired: false };
    }
  })();

  // `my_account_access` answers for a signed-in caller with BOTH rows: the 16+
  // account check (`status`) and the 18+ adult check (`adult_status`). They are
  // separate columns on purpose, so one approval can never stand in for the
  // other.
  const accessPromise = (async (): Promise<{ data: unknown; error: unknown }> => {
    try {
      return await withTimeout(
        (
          supabase as unknown as {
            rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;
          }
        ).rpc("my_account_access"),
        5000,
        { data: null, error: new Error("Account access check timed out") },
      );
    } catch (err) {
      return { data: null, error: err };
    }
  })();

  const access = await accessPromise;
  const { data, error } = access;
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        status?: string | null;
        document_type?: string | null;
        country?: string | null;
        submitted_at?: string | null;
        reviewed_at?: string | null;
        rejection_reason?: string | null;
        is_adult?: boolean | null;
        exempt?: boolean | null;
        adult_status?: string | null;
        adult_submitted_at?: string | null;
        adult_reviewed_at?: string | null;
        adult_rejection_reason?: string | null;
        id_required?: boolean | null;
      }
    | null
    | undefined;

  if (!error && row) {
    const status = normaliseStatus(row.status);
    const exempt = row.exempt === true;
    const hasDbRequirement = typeof row.id_required === "boolean";
    // When the database already confirmed the account is approved, exempt, or
    // outside the UK (`id_required: false`), keep region sync running in the
    // background instead of stalling app launch.
    if (exempt || status === "approved" || (hasDbRequirement && row.id_required === false)) {
      void regionPromise;
      return {
        status,
        documentType: row.document_type ?? null,
        country: row.country ?? null,
        submittedAt: row.submitted_at ?? null,
        reviewedAt: row.reviewed_at ?? null,
        rejectionReason: row.rejection_reason ?? null,
        adultStatus: normaliseStatus(row.adult_status),
        adultSubmittedAt: row.adult_submitted_at ?? null,
        adultReviewedAt: row.adult_reviewed_at ?? null,
        adultRejectionReason: row.adult_rejection_reason ?? null,
        isAdult: row.is_adult === true,
        exempt,
        idRequired: false,
      };
    }
  }

  const region = await regionPromise;
  if (error || !row) {
    // The migration or Supabase session may not be active (e.g. preview or
    // Firebase phone auth). Keep 18+ adult access locked, and only require the
    // 16+ UK check if the server explicitly confirmed the caller is in GB.
    return { ...EMPTY, idRequired: region.resolved ? region.idRequired : false };
  }
  const dbRequiresId = typeof row.id_required === "boolean" ? row.id_required : null;
  return {
    status: normaliseStatus(row.status),
    documentType: row.document_type ?? null,
    country: row.country ?? null,
    submittedAt: row.submitted_at ?? null,
    reviewedAt: row.reviewed_at ?? null,
    rejectionReason: row.rejection_reason ?? null,
    adultStatus: normaliseStatus(row.adult_status),
    adultSubmittedAt: row.adult_submitted_at ?? null,
    adultReviewedAt: row.adult_reviewed_at ?? null,
    adultRejectionReason: row.adult_rejection_reason ?? null,
    isAdult: row.is_adult === true,
    exempt: row.exempt === true,
    // If syncAccountRegion just updated the caller's region (e.g. GB -> US),
    // prefer the fresh sync result; otherwise keep any explicit DB requirement.
    idRequired: region.resolved ? region.idRequired : (dbRequiresId ?? false),
  };
}

/**
 * Reads the caller's own verification rows.
 *
 * `my_account_access()` is SECURITY DEFINER and filtered to `auth.uid()`, so
 * this can never return somebody else's checks. A signed-out caller gets
 * `none` for both.
 */
export async function fetchAgeVerification(): Promise<AgeVerification> {
  if (cachedAgeVerification && Date.now() - cachedAgeVerification.at < AGE_VERIFICATION_TTL_MS) {
    return cachedAgeVerification.value;
  }
  if (inflightAgeVerification) return inflightAgeVerification;

  inflightAgeVerification = loadAgeVerificationUncached()
    .then((result) => {
      cachedAgeVerification = { value: result, at: Date.now() };
      return result;
    })
    .finally(() => {
      inflightAgeVerification = null;
    });

  return inflightAgeVerification;
}

/**
 * Verification state for the current viewer.
 *
 * The two approvals are exposed separately and never merged:
 *   - `idApproved`  -> the 16+ account check. Lets the account use the app.
 *   - `approved`    -> the 18+ adult check. Unlocks 18+ videos and Dating.
 *
 * `loading` stays true until the first read settles so a card never flashes an
 * unlocked video before the answer arrives.
 */
export function useAgeVerification(enabled = true) {
  const [verification, setVerification] = useState<AgeVerification>(() =>
    enabled &&
    cachedAgeVerification &&
    Date.now() - cachedAgeVerification.at < AGE_VERIFICATION_TTL_MS
      ? cachedAgeVerification.value
      : EMPTY,
  );
  const [loading, setLoading] = useState(
    () =>
      enabled &&
      !(cachedAgeVerification && Date.now() - cachedAgeVerification.at < AGE_VERIFICATION_TTL_MS),
  );
  const [checked, setChecked] = useState(
    () =>
      !enabled ||
      Boolean(
        cachedAgeVerification && Date.now() - cachedAgeVerification.at < AGE_VERIFICATION_TTL_MS,
      ),
  );

  const refresh = useCallback(async () => {
    clearAgeVerificationCache();
    setLoading(true);
    try {
      const next = await fetchAgeVerification();
      setVerification(next);
    } finally {
      setLoading(false);
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      setChecked(true);
      return;
    }
    let alive = true;
    const sync = () => {
      void fetchAgeVerification().then((next) => {
        if (!alive) return;
        setVerification(next);
        setLoading(false);
        setChecked(true);
      });
    };
    sync();
    const onCountryMode = () => {
      clearAgeVerificationCache();
      sync();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("coolerup:country-test-mode", onCountryMode);
    }
    return () => {
      alive = false;
      if (typeof window !== "undefined") {
        window.removeEventListener("coolerup:country-test-mode", onCountryMode);
      }
    };
  }, [enabled]);

  const accountStatus = verification.status;
  const adultStatus = verification.adultStatus;

  return {
    verification,
    /** 16+ ACCOUNT check status. Drives the app-wide ID lock only. */
    status: accountStatus,
    accountStatus,
    /** 18+ ADULT check status. Drives 18+ videos and Dating only. */
    adultStatus,
    /**
     * Adult access (18+ videos, Dating): the ADULT check is approved and that
     * ID shows 18 or older. A 16+ account approval never sets this.
     */
    approved: adultStatus === "approved" && verification.isAdult,
    /** Account access: the 16+ ACCOUNT check is approved. Never grants 18+. */
    idApproved: accountStatus === "approved",
    /**
     * Whether the 16+ account check applies to this account. UK-only: false
     * everywhere else, and never affects 18+ videos or Dating.
     */
    idRequired: verification.idRequired === true,
    exempt: verification.exempt,
    /** Account check states. */
    pending: accountStatus === "pending",
    rejected: accountStatus === "rejected",
    /** Adult check states. */
    adultPending: adultStatus === "pending",
    adultRejected: adultStatus === "rejected",
    loading,
    checked,
    refresh,
  };
}

function extensionFor(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/heic" || file.type === "image/heif") return "heic";
  return "jpg";
}

async function uploadOne(
  userId: string,
  kind: IdCheckKind,
  which: "id" | "selfie",
  file: File,
): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Upload a photo, not a document file.");
  }
  if (file.size === 0) throw new Error("That file is empty. Pick another photo.");
  if (file.size > AGE_DOC_MAX_BYTES) {
    throw new Error(
      `That photo is ${(file.size / (1024 * 1024)).toFixed(0)} MB. The limit is 12 MB.`,
    );
  }
  // The two checks keep their uploads in separate folders so a 16+ document is
  // never mistaken for an 18+ one during review.
  const prefix = kind === "adult" ? "adult-" : "";
  const path = `${userId}/${prefix}${which}-${safeRandomUUID()}.${extensionFor(file)}`;
  const { error } = await supabase.storage
    .from(AGE_VERIFY_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: true });
  if (error) throw error;
  return path;
}

/**
 * Uploads the ID photo and the selfie, then files the chosen check.
 *
 * `kind` decides which of the two independent flows is filed: "account" files
 * the 16+ check, "adult" files the 18+ check. Both objects land in the caller's
 * own folder, and the RPC re-checks that prefix server-side, so a submission
 * can never point at someone else's file.
 */
export async function submitAgeVerification(input: {
  kind?: IdCheckKind;
  document: File;
  selfie: File;
  documentType: IdType;
  country?: string | null;
  idDateOfBirth?: string | null;
}): Promise<void> {
  const kind: IdCheckKind = input.kind === "adult" ? "adult" : "account";
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to verify your ID");
  if (!input.idDateOfBirth) throw new Error("Add the date of birth shown on your ID.");

  const documentPath = await uploadOne(user.id, kind, "id", input.document);
  let selfiePath: string;
  try {
    selfiePath = await uploadOne(user.id, kind, "selfie", input.selfie);
  } catch (err) {
    // Don't leave an orphaned ID photo behind if the second upload fails.
    await supabase.storage.from(AGE_VERIFY_BUCKET).remove([documentPath]);
    throw err;
  }

  const args = {
    _document_type: input.documentType,
    _document_path: documentPath,
    _selfie_path: selfiePath,
    ...(input.country != null ? { _country: input.country } : {}),
    ...(input.idDateOfBirth != null ? { _id_date_of_birth: input.idDateOfBirth } : {}),
  };
  // Two distinct RPCs: the 16+ account check and the 18+ adult check are filed
  // into different tables and reviewed by different queues.
  const { error } =
    kind === "adult"
      ? await supabase.rpc("submit_adult_verification", args)
      : await supabase.rpc("submit_age_verification", args);
  if (error) {
    await supabase.storage.from(AGE_VERIFY_BUCKET).remove([documentPath, selfiePath]);
    throw error;
  }
  clearAgeVerificationCache();
}

/** Short-lived preview URL for an upload the caller is allowed to read. */
export async function signedAgeDocUrl(path: string, seconds = 300): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from(AGE_VERIFY_BUCKET)
    .createSignedUrl(path, seconds);
  if (error) return null;
  return data?.signedUrl ?? null;
}
