export const GOOGLE_MEET_SCOPES = [
  "https://www.googleapis.com/auth/meetings.space.created",
  "https://www.googleapis.com/auth/meetings.space.readonly",
  "https://www.googleapis.com/auth/meetings.space.settings",
] as const;

const MEET_API_BASE = "https://meet.googleapis.com/v2";
const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const DEFAULT_GOOGLE_OAUTH_CLIENT_ID =
  "1072602495480-kd01417oihp31qus4t4ou59ss2dm5thh.apps.googleusercontent.com";

export type GoogleMeetUser = {
  sub?: string;
  email?: string | null;
  displayName?: string | null;
  picture?: string | null;
};

type GisTokenResponse = {
  access_token?: string;
  error?: string;
  error_description?: string;
};

type GisTokenError = {
  type?: string;
  message?: string;
};

type GisTokenClient = {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
};

type GoogleIdentityWindow = Window & {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient?: (config: {
          client_id: string;
          scope: string;
          prompt?: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: GisTokenError) => void;
        }) => GisTokenClient;
        revoke?: (token: string, done?: () => void) => void;
      };
    };
  };
};

export type MeetAccessType = "ACCESS_TYPE_UNSPECIFIED" | "OPEN" | "TRUSTED" | "RESTRICTED";
export type MeetEntryPointAccess = "ENTRY_POINT_ACCESS_UNSPECIFIED" | "ALL" | "CREATOR_APP_ONLY";

export type MeetSpaceConfig = {
  accessType?: MeetAccessType;
  entryPointAccess?: MeetEntryPointAccess;
};

export type MeetSpace = {
  name: string;
  meetingUri?: string;
  meetingCode?: string;
  config?: MeetSpaceConfig;
  activeConference?: {
    conferenceRecord?: string;
  };
};

export type MeetConferenceRecord = {
  name: string;
  startTime?: string;
  endTime?: string;
  expireTime?: string;
  space?: string;
};

export type MeetParticipant = {
  name: string;
  earliestStartTime?: string;
  latestEndTime?: string;
  signedinUser?: {
    user?: string;
    displayName?: string;
  };
  anonymousUser?: {
    displayName?: string;
  };
  phoneUser?: {
    displayName?: string;
  };
};

export type MeetRecording = {
  name: string;
  state?: "STATE_UNSPECIFIED" | "STARTED" | "ENDED" | "FILE_GENERATED";
  startTime?: string;
  endTime?: string;
  driveDestination?: {
    file?: string;
    exportUri?: string;
  };
};

export type GoogleMeetAuthState = {
  isCheckingAuth: boolean;
  user: GoogleMeetUser | null;
  hasToken: boolean;
  needsAuth: boolean;
};

export class MeetAuthExpiredError extends Error {
  constructor(message = "Google Meet session expired. Please sign in with Google again.") {
    super(message);
    this.name = "MeetAuthExpiredError";
  }
}

export class MeetApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "MeetApiError";
    this.status = status;
  }
}

// Keep the Google Meet OAuth access token strictly in memory — never localStorage/sessionStorage.
let cachedMeetAccessToken: string | null = null;
let isSigningIn = false;
let currentAuthUser: GoogleMeetUser | null = null;
let isCheckingAuthState = false;
let gisLoadPromise: Promise<void> | null = null;
const meetAuthListeners = new Set<(state: GoogleMeetAuthState) => void>();

function getGoogleOAuthClientId(): string {
  const configured = (import.meta.env["VITE_GOOGLE_CLIENT_ID"] as string | undefined)?.trim();
  return configured || DEFAULT_GOOGLE_OAUTH_CLIENT_ID;
}

function buildAuthState(): GoogleMeetAuthState {
  const user = currentAuthUser;
  const hasToken = Boolean(cachedMeetAccessToken);
  return {
    isCheckingAuth: isCheckingAuthState,
    user,
    hasToken,
    needsAuth: !isCheckingAuthState && !hasToken,
  };
}

function notifyMeetAuthListeners(): void {
  const state = buildAuthState();
  for (const listener of meetAuthListeners) {
    listener(state);
  }
}

export function getGoogleMeetAuthSnapshot(): GoogleMeetAuthState {
  return buildAuthState();
}

export function getCachedMeetAccessToken(): string | null {
  return cachedMeetAccessToken;
}

export function clearMeetAccessToken(): void {
  cachedMeetAccessToken = null;
  notifyMeetAuthListeners();
}

export function resetGoogleMeetAuthState(): void {
  cachedMeetAccessToken = null;
  isSigningIn = false;
  currentAuthUser = null;
  isCheckingAuthState = false;
  gisLoadPromise = null;
  notifyMeetAuthListeners();
}

export function subscribeGoogleMeetAuth(
  listener: (state: GoogleMeetAuthState) => void,
): () => void {
  isCheckingAuthState = false;
  meetAuthListeners.add(listener);
  listener(buildAuthState());

  return () => {
    meetAuthListeners.delete(listener);
  };
}

async function ensureGoogleIdentityServices(): Promise<NonNullable<
  NonNullable<NonNullable<GoogleIdentityWindow["google"]>["accounts"]>["oauth2"]
> | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const win = window as GoogleIdentityWindow;
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return win.google.accounts.oauth2;
  }

  if (!gisLoadPromise) {
    gisLoadPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
      if (existing) {
        if (win.google?.accounts?.oauth2?.initTokenClient) {
          resolve();
          return;
        }
        existing.addEventListener("load", () => resolve(), { once: true });
        existing.addEventListener(
          "error",
          () => reject(new Error("Failed to load Google Sign-In script.")),
          { once: true },
        );
        return;
      }

      const script = document.createElement("script");
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Failed to load Google Sign-In script."));
      document.head.appendChild(script);
    });
  }

  try {
    await gisLoadPromise;
  } catch {
    gisLoadPromise = null;
    return null;
  }

  return win.google?.accounts?.oauth2 ?? null;
}

async function fetchGoogleUserProfile(accessToken: string): Promise<GoogleMeetUser> {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      return { email: null, displayName: "Google Meet account" };
    }
    const data = (await res.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    return {
      ...(data.sub ? { sub: data.sub } : {}),
      email: data.email ?? null,
      displayName: data.name ?? data.email ?? "Google Meet account",
      picture: data.picture ?? null,
    };
  } catch {
    return { email: null, displayName: "Google Meet account" };
  }
}

export async function signInWithGoogleMeet(): Promise<
  | { user: GoogleMeetUser; accessToken: string; error?: undefined }
  | { user?: undefined; accessToken?: undefined; error: string }
> {
  if (isSigningIn) {
    return { error: "Google sign-in is already open." };
  }

  const clientId = getGoogleOAuthClientId();
  if (!clientId) {
    return { error: "Google sign-in is unavailable in this environment." };
  }

  const oauth2 = await ensureGoogleIdentityServices();
  if (!oauth2?.initTokenClient) {
    return { error: "Google sign-in is unavailable in this environment." };
  }

  isSigningIn = true;
  try {
    const tokenResult = await new Promise<
      { accessToken: string; error?: undefined } | { accessToken?: undefined; error: string }
    >((resolve) => {
      let settled = false;
      const settle = (
        value:
          { accessToken: string; error?: undefined } | { accessToken?: undefined; error: string },
      ) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };

      const tokenClient = oauth2.initTokenClient!({
        client_id: clientId,
        scope: [
          ...GOOGLE_MEET_SCOPES,
          "https://www.googleapis.com/auth/userinfo.email",
          "https://www.googleapis.com/auth/userinfo.profile",
        ].join(" "),
        prompt: "select_account",
        callback: (response) => {
          if (response.error || !response.access_token) {
            if (response.error === "access_denied") {
              settle({
                error:
                  "Google did not grant Meet permissions. Please approve Google Meet access and try again.",
              });
              return;
            }
            settle({
              error:
                response.error_description ||
                "Google did not grant Meet permissions. Please approve Google Meet access and try again.",
            });
            return;
          }
          settle({ accessToken: response.access_token });
        },
        error_callback: (err) => {
          if (err.type === "popup_closed") {
            settle({ error: "Google sign-in was cancelled." });
            return;
          }
          if (err.type === "popup_failed_to_open") {
            settle({
              error: "Pop-up was blocked by the browser. Please allow pop-ups and try again.",
            });
            return;
          }
          settle({ error: err.message || "Unable to sign in with Google Meet." });
        },
      });

      tokenClient.requestAccessToken({ prompt: "select_account" });
    });

    if (!tokenResult.accessToken) {
      cachedMeetAccessToken = null;
      notifyMeetAuthListeners();
      return { error: tokenResult.error ?? "Unable to sign in with Google Meet." };
    }

    cachedMeetAccessToken = tokenResult.accessToken;
    const user = await fetchGoogleUserProfile(tokenResult.accessToken);
    currentAuthUser = user;
    isCheckingAuthState = false;
    notifyMeetAuthListeners();
    return { user, accessToken: tokenResult.accessToken };
  } catch (err) {
    const message =
      err && typeof err === "object" && "message" in err && typeof err.message === "string"
        ? err.message
        : "Unable to sign in with Google Meet.";
    return { error: message };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleMeet(): Promise<void> {
  const token = cachedMeetAccessToken;
  cachedMeetAccessToken = null;
  currentAuthUser = null;
  isCheckingAuthState = false;

  if (token && typeof window !== "undefined") {
    const win = window as GoogleIdentityWindow;
    try {
      win.google?.accounts?.oauth2?.revoke?.(token);
    } catch {
      // Best-effort token revocation; memory token is already cleared.
    }
  }
  notifyMeetAuthListeners();
}

export function isSafeGoogleMeetUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function extractMeetSpaceId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Reject dangerous or non-http(s) URI schemes right away.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;

  if (/^(https?:\/\/)?(www\.)?meet\.google\.com\//i.test(trimmed)) {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const url = new URL(normalized);
      if (url.hostname.toLowerCase() !== "meet.google.com") return null;
      candidate = url.pathname.replace(/^\/+|\/+$/g, "");
    } catch {
      return null;
    }
  } else if (/^https?:\/\//i.test(trimmed)) {
    // Reject arbitrary non-Meet URLs.
    return null;
  }

  if (candidate.startsWith("spaces/")) {
    candidate = candidate.slice("spaces/".length);
  }

  // Strip optional trailing slashes or lookup fragments.
  candidate = candidate.split("/")[0]?.trim() ?? "";

  if (!/^[A-Za-z0-9_-]{3,128}$/.test(candidate)) {
    return null;
  }

  return candidate;
}

function validateConferenceResourceName(conferenceName: string): string {
  const trimmed = conferenceName.trim();
  if (!/^conferenceRecords\/[A-Za-z0-9_-]{3,160}$/.test(trimmed)) {
    throw new MeetApiError(400, "Invalid Google Meet conference record identifier.");
  }
  return trimmed;
}

async function meetFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = cachedMeetAccessToken;
  if (!token) {
    throw new MeetAuthExpiredError();
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${MEET_API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    cachedMeetAccessToken = null;
    notifyMeetAuthListeners();
    throw new MeetAuthExpiredError();
  }

  if (!response.ok) {
    let apiMessage = `Google Meet request failed (${response.status}).`;
    try {
      const data = (await response.json()) as { error?: { message?: string } };
      if (data?.error?.message) {
        apiMessage = data.error.message;
      }
    } catch {
      // Keep default status message when body is not JSON.
    }
    throw new MeetApiError(response.status, apiMessage);
  }

  if (response.status === 204) {
    return {} as T;
  }

  const text = await response.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export async function createMeetSpace(options?: {
  accessType?: MeetAccessType;
  entryPointAccess?: MeetEntryPointAccess;
}): Promise<MeetSpace> {
  const config: MeetSpaceConfig = {};
  if (options?.accessType && options.accessType !== "ACCESS_TYPE_UNSPECIFIED") {
    config.accessType = options.accessType;
  }
  if (options?.entryPointAccess && options.entryPointAccess !== "ENTRY_POINT_ACCESS_UNSPECIFIED") {
    config.entryPointAccess = options.entryPointAccess;
  }

  const body = Object.keys(config).length > 0 ? { config } : {};
  return meetFetch<MeetSpace>("/spaces", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function getMeetSpace(spaceIdOrUrl: string): Promise<MeetSpace> {
  const id = extractMeetSpaceId(spaceIdOrUrl);
  if (!id) {
    throw new MeetApiError(400, "Enter a valid Google Meet link, meeting code, or space ID.");
  }
  return meetFetch<MeetSpace>(`/spaces/${encodeURIComponent(id)}`);
}

export async function updateMeetSpaceSettings(
  spaceNameOrId: string,
  config: MeetSpaceConfig,
): Promise<MeetSpace> {
  const id = extractMeetSpaceId(spaceNameOrId);
  if (!id) {
    throw new MeetApiError(400, "Invalid Google Meet space identifier.");
  }

  const updateMasks: string[] = [];
  const nextConfig: MeetSpaceConfig = {};

  if (config.accessType && config.accessType !== "ACCESS_TYPE_UNSPECIFIED") {
    nextConfig.accessType = config.accessType;
    updateMasks.push("config.accessType");
  }
  if (config.entryPointAccess && config.entryPointAccess !== "ENTRY_POINT_ACCESS_UNSPECIFIED") {
    nextConfig.entryPointAccess = config.entryPointAccess;
    updateMasks.push("config.entryPointAccess");
  }

  if (updateMasks.length === 0) {
    throw new MeetApiError(400, "Select at least one space setting to update.");
  }

  const maskQuery = encodeURIComponent(updateMasks.join(","));
  return meetFetch<MeetSpace>(`/spaces/${encodeURIComponent(id)}?updateMask=${maskQuery}`, {
    method: "PATCH",
    body: JSON.stringify({ config: nextConfig }),
  });
}

export async function endActiveConference(spaceNameOrId: string): Promise<void> {
  const id = extractMeetSpaceId(spaceNameOrId);
  if (!id) {
    throw new MeetApiError(400, "Invalid Google Meet space identifier.");
  }

  await meetFetch<Record<string, never>>(`/spaces/${encodeURIComponent(id)}:endActiveConference`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function listConferenceRecords(pageSize = 10): Promise<MeetConferenceRecord[]> {
  const clamped = Math.max(1, Math.min(50, Math.floor(pageSize)));
  const data = await meetFetch<{ conferenceRecords?: MeetConferenceRecord[] }>(
    `/conferenceRecords?pageSize=${clamped}`,
  );
  return Array.isArray(data.conferenceRecords) ? data.conferenceRecords : [];
}

export async function listConferenceParticipants(
  conferenceName: string,
  pageSize = 25,
): Promise<MeetParticipant[]> {
  const safeName = validateConferenceResourceName(conferenceName);
  const clamped = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const data = await meetFetch<{ participants?: MeetParticipant[] }>(
    `/${safeName}/participants?pageSize=${clamped}`,
  );
  return Array.isArray(data.participants) ? data.participants : [];
}

export async function listConferenceRecordings(
  conferenceName: string,
  pageSize = 10,
): Promise<MeetRecording[]> {
  const safeName = validateConferenceResourceName(conferenceName);
  const clamped = Math.max(1, Math.min(50, Math.floor(pageSize)));
  const data = await meetFetch<{ recordings?: MeetRecording[] }>(
    `/${safeName}/recordings?pageSize=${clamped}`,
  );
  return Array.isArray(data.recordings) ? data.recordings : [];
}

export function formatAccessTypeLabel(accessType?: MeetAccessType): string {
  switch (accessType) {
    case "OPEN":
      return "Open — anyone with the link can join";
    case "TRUSTED":
      return "Trusted — org & invited guests without knocking";
    case "RESTRICTED":
      return "Restricted — invited guests only";
    default:
      return "Workspace default";
  }
}

export function formatEntryPointLabel(entryPoint?: MeetEntryPointAccess): string {
  switch (entryPoint) {
    case "ALL":
      return "All entry points allowed";
    case "CREATOR_APP_ONLY":
      return "Creator app entry points only";
    default:
      return "Default entry points";
  }
}

export function formatParticipantName(participant: MeetParticipant): string {
  const signedIn = participant.signedinUser?.displayName?.trim();
  if (signedIn) return signedIn;
  const anon = participant.anonymousUser?.displayName?.trim();
  if (anon) return `${anon} (Guest)`;
  const phone = participant.phoneUser?.displayName?.trim();
  if (phone) return `${phone} (Phone)`;
  return "Meeting participant";
}

export function formatMeetTimestamp(iso?: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatMeetDuration(startIso?: string, endIso?: string): string {
  if (!startIso) return "—";
  const start = new Date(startIso).getTime();
  if (Number.isNaN(start)) return "—";
  if (!endIso) return "Live now";
  const end = new Date(endIso).getTime();
  if (Number.isNaN(end) || end < start) return "—";
  const totalMinutes = Math.max(1, Math.round((end - start) / 60000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}
