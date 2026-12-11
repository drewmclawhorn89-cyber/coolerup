/**
 * Coolerup · Real ID verification (browser side)
 *
 * The Date of Birth on an account is typed in by the user, so it proves
 * nothing. 18+ videos therefore stay locked until a moderator has approved a
 * government ID photo and a matching selfie.
 *
 * This module is the only client entry point:
 *   - `useAgeVerification()` reads the caller's own status
 *   - `submitAgeVerification()` uploads the two images and files the request
 *   - `signedAgeDocUrl()` lets the owner (or an admin) preview an upload
 *
 * The status column is never written from here. `submit_age_verification()`
 * forces `pending`, and only `admin_review_age_verification()` can approve.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { syncAccountRegion } from "@/lib/accountRegion.functions";

/** Private bucket. Never public: these are identity documents. */
export const AGE_VERIFY_BUCKET = "age-verification";

/** Max size per image. A phone photo of an ID is well under this. */
export const AGE_DOC_MAX_BYTES = 12 * 1024 * 1024;

/** Accepted image types for both uploads. */
export const AGE_DOC_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif";

export type AgeVerificationStatus = "none" | "pending" | "approved" | "rejected";

export type AgeVerification = {
  status: AgeVerificationStatus;
  documentType: string | null;
  country: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  /** The approved ID shows the person is 18 or older. */
  isAdult: boolean;
  /** Admins and labeled bot accounts never need an ID check. */
  exempt: boolean;
  /** UK account lock only; never grants adult access. */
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

/** Copy shown when a check is already in the moderator queue. */
export const AGE_VERIFY_PENDING_MESSAGE =
  "Your ID is being reviewed. 18+ videos unlock once it's approved.";

/** Copy shown after a rejection. */
export const AGE_VERIFY_REJECTED_MESSAGE =
  "Your ID check was rejected. Submit a new photo to try again.";

/** Copy shown when the account has no Date of Birth at all. */
export const AGE_DOB_MISSING_MESSAGE = "Add your date of birth in Settings first";

const EMPTY: AgeVerification = {
  status: "none",
  documentType: null,
  country: null,
  submittedAt: null,
  reviewedAt: null,
  rejectionReason: null,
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

async function loadAgeVerificationUncached(): Promise<AgeVerification> {
  let idRequired = false;
  try {
    idRequired = (await syncAccountRegion()).idRequired;
  } catch {
    // The hosting request may have no country (including preview). Preserve a
    // previously confirmed UK requirement, but never turn an unknown into GB.
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data } = await supabase.rpc("account_id_required", { _uid: user.id });
      idRequired = data === true;
    }
  }
  // `my_account_access` always answers for a signed-in caller: the ID check's
  // status, whether that ID shows an adult, and whether the account is exempt.
  const { data, error } = await (
    supabase as unknown as {
      rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;
    }
  ).rpc("my_account_access");
  if (error) {
    // The migration may not be applied yet. Treat that as "not verified"
    // rather than throwing: the gate must fail closed, not crash the feed.
    return { ...EMPTY, idRequired };
  }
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
      }
    | null
    | undefined;
  if (!row) return { ...EMPTY, idRequired };
  return {
    status: normaliseStatus(row.status),
    documentType: row.document_type ?? null,
    country: row.country ?? null,
    submittedAt: row.submitted_at ?? null,
    reviewedAt: row.reviewed_at ?? null,
    rejectionReason: row.rejection_reason ?? null,
    isAdult: row.is_adult === true,
    exempt: row.exempt === true,
    idRequired,
  };
}

/**
 * Reads the caller's own verification row.
 *
 * `my_age_verification()` is SECURITY DEFINER and filtered to `auth.uid()`, so
 * this can never return somebody else's check. A signed-out caller gets `none`.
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
 * `approved` (an approved ID showing 18+) is the only state that unlocks 18+
 * content; `idApproved` is what lets an account use the app at all. `loading` stays true
 * until the first read settles so a card never flashes an unlocked video before
 * the answer arrives.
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
    void (async () => {
      const next = await fetchAgeVerification();
      if (!alive) return;
      setVerification(next);
      setLoading(false);
      setChecked(true);
    })();
    return () => {
      alive = false;
    };
  }, [enabled]);

  return {
    verification,
    status: verification.status,
    /** Adult access (18+ videos, Dating): an approved ID that shows 18 or older. */
    approved: verification.status === "approved" && verification.isAdult,
    /** Account access: an admin approved the ID (16 or older). */
    idApproved: verification.status === "approved",
    exempt: verification.exempt,
    pending: verification.status === "pending",
    rejected: verification.status === "rejected",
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

async function uploadOne(userId: string, kind: "id" | "selfie", file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Upload a photo, not a document file.");
  }
  if (file.size === 0) throw new Error("That file is empty. Pick another photo.");
  if (file.size > AGE_DOC_MAX_BYTES) {
    throw new Error(
      `That photo is ${(file.size / (1024 * 1024)).toFixed(0)} MB. The limit is 12 MB.`,
    );
  }
  const path = `${userId}/${kind}-${crypto.randomUUID()}.${extensionFor(file)}`;
  const { error } = await supabase.storage
    .from(AGE_VERIFY_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: true });
  if (error) throw error;
  return path;
}

/**
 * Uploads the ID photo and the selfie, then files the check.
 *
 * Both objects land in the caller's own folder, and the RPC re-checks that
 * prefix server-side, so a submission can never point at someone else's file.
 */
export async function submitAgeVerification(input: {
  document: File;
  selfie: File;
  documentType: IdType;
  country?: string | null;
  idDateOfBirth?: string | null;
}): Promise<void> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to verify your ID");
  if (!input.idDateOfBirth) throw new Error("Add the date of birth shown on your ID.");

  const documentPath = await uploadOne(user.id, "id", input.document);
  let selfiePath: string;
  try {
    selfiePath = await uploadOne(user.id, "selfie", input.selfie);
  } catch (err) {
    // Don't leave an orphaned ID photo behind if the second upload fails.
    await supabase.storage.from(AGE_VERIFY_BUCKET).remove([documentPath]);
    throw err;
  }

  const { error } = await supabase.rpc("submit_age_verification", {
    _document_type: input.documentType,
    _document_path: documentPath,
    _selfie_path: selfiePath,
    ...(input.country != null ? { _country: input.country } : {}),
    ...(input.idDateOfBirth != null ? { _id_date_of_birth: input.idDateOfBirth } : {}),
  });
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
