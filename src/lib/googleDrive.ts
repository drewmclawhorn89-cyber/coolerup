import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import firebaseConfig from "../../firebase-applet-config.json";

export const GOOGLE_DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.activity",
  "https://www.googleapis.com/auth/drive.activity.readonly",
  "https://www.googleapis.com/auth/drive.appdata",
  "https://www.googleapis.com/auth/drive.apps.readonly",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.install",
  "https://www.googleapis.com/auth/drive.meet.readonly",
  "https://www.googleapis.com/auth/drive.metadata",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/drive.photos.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.scripts",
] as const;

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_ACTIVITY_ENDPOINT = "https://driveactivity.googleapis.com/v2/activity:query";
export const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

let isSigningIn = false;
// Store the Workspace OAuth access token strictly in memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;

function getDriveAuthInstance() {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  return getAuth(app);
}

function buildDriveProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: "consent" });
  return provider;
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
): () => void {
  const auth = getDriveAuthInstance();
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
      return;
    }
    if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  const auth = getDriveAuthInstance();
  const provider = buildDriveProvider();
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("Could not obtain a Google Drive access token. Please try signing in again.");
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  const auth = getDriveAuthInstance();
  await signOut(auth);
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export class DriveAuthError extends Error {
  constructor(message = "Your Google Drive session expired. Please sign in again.") {
    super(message);
    this.name = "DriveAuthError";
  }
}

export type DriveFileOwner = {
  displayName?: string;
  emailAddress?: string;
};

export type DriveFileItem = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  starred?: boolean;
  trashed?: boolean;
  webViewLink?: string;
  iconLink?: string;
  thumbnailLink?: string;
  parents?: string[];
  owners?: DriveFileOwner[];
};

export type DriveAboutInfo = {
  user?: {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  };
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  };
};

export type DriveFilter = "all" | "folders" | "media" | "starred" | "shared" | "trash";

export type DriveActivityItem = {
  timestamp?: string;
  timeRange?: { startTime?: string; endTime?: string };
  primaryActionDetail?: Record<string, unknown>;
  targets?: Array<{
    driveItem?: {
      name?: string;
      title?: string;
      mimeType?: string;
    };
  }>;
  actors?: Array<{
    user?: {
      knownUser?: {
        personName?: string;
        isCurrentUser?: boolean;
      };
    };
  }>;
};

async function driveFetch(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthError();
  }
  if (!res.ok) {
    let message = `Google Drive request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: { message?: string } };
      if (payload.error?.message) {
        message = payload.error.message;
      }
    } catch {
      /* keep HTTP fallback message */
    }
    throw new Error(message);
  }
  return res;
}

function escapeDriveQuery(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
}

export async function fetchDriveAbout(token: string): Promise<DriveAboutInfo> {
  const params = new URLSearchParams({
    fields:
      "user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)",
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/about?${params.toString()}`, token);
  return (await res.json()) as DriveAboutInfo;
}

export async function listDriveFiles(
  token: string,
  options: {
    folderId?: string | null;
    filter?: DriveFilter;
    searchQuery?: string;
    pageToken?: string;
    pageSize?: number;
  } = {},
): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const filter = options.filter ?? "all";
  const trimmedSearch = options.searchQuery?.trim() ?? "";
  const clauses: string[] = [];

  if (filter === "trash") {
    clauses.push("trashed = true");
  } else {
    clauses.push("trashed = false");
  }

  if (trimmedSearch) {
    clauses.push(`name contains '${escapeDriveQuery(trimmedSearch)}'`);
  } else if (filter === "all") {
    clauses.push(`'${escapeDriveQuery(options.folderId || "root")}' in parents`);
  } else if (filter === "folders") {
    clauses.push(`mimeType = '${FOLDER_MIME_TYPE}'`);
  } else if (filter === "media") {
    clauses.push(
      "(mimeType contains 'video/' or mimeType contains 'image/' or mimeType contains 'audio/')",
    );
  } else if (filter === "starred") {
    clauses.push("starred = true");
  } else if (filter === "shared") {
    clauses.push("sharedWithMe = true");
  }

  const params = new URLSearchParams({
    q: clauses.join(" and "),
    pageSize: String(options.pageSize ?? 50),
    orderBy: "folder,modifiedTime desc",
    includeItemsFromAllDrives: "true",
    supportsAllDrives: "true",
    fields:
      "nextPageToken,files(id,name,mimeType,size,modifiedTime,starred,trashed,webViewLink,iconLink,thumbnailLink,parents,owners(displayName,emailAddress))",
  });
  if (options.pageToken) {
    params.set("pageToken", options.pageToken);
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${params.toString()}`, token);
  return (await res.json()) as { files: DriveFileItem[]; nextPageToken?: string };
}

export async function listDriveActivity(
  token: string,
  pageToken?: string,
): Promise<{ activities: DriveActivityItem[]; nextPageToken?: string }> {
  const body: Record<string, unknown> = { pageSize: 30 };
  if (pageToken) {
    body["pageToken"] = pageToken;
  }
  const res = await driveFetch(DRIVE_ACTIVITY_ENDPOINT, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as {
    activities?: DriveActivityItem[];
    nextPageToken?: string;
  };
  return {
    activities: data.activities ?? [],
    ...(data.nextPageToken ? { nextPageToken: data.nextPageToken } : {}),
  };
}

export async function createDriveFolder(
  token: string,
  name: string,
  parentId?: string | null,
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: name.trim(),
    mimeType: FOLDER_MIME_TYPE,
  };
  if (parentId && parentId !== "root") {
    metadata["parents"] = [parentId];
  }
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files?supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,webViewLink,parents`,
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function uploadDriveFile(
  token: string,
  file: File,
  parentId?: string | null,
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: file.name,
  };
  if (parentId && parentId !== "root") {
    metadata["parents"] = [parentId];
  }
  const form = new FormData();
  form.append(
    "metadata",
    new Blob([JSON.stringify(metadata)], { type: "application/json" }),
  );
  form.append("file", file);

  const res = await driveFetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,size,modifiedTime,starred,trashed,webViewLink,parents`,
    token,
    {
      method: "POST",
      body: form,
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function renameDriveFile(
  token: string,
  fileId: string,
  name: string,
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,size,modifiedTime,starred,trashed,webViewLink`,
    token,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function setDriveFileStarred(
  token: string,
  fileId: string,
  starred: boolean,
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,starred`,
    token,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ starred }),
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function setDriveFileTrashed(
  token: string,
  fileId: string,
  trashed: boolean,
): Promise<DriveFileItem> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,trashed`,
    token,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed }),
    },
  );
  return (await res.json()) as DriveFileItem;
}

export async function deleteDriveFileForever(token: string, fileId: string): Promise<void> {
  await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    token,
    {
      method: "DELETE",
    },
  );
}

export async function downloadDriveFileBlob(token: string, fileId: string): Promise<Blob> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    token,
  );
  return await res.blob();
}

export function formatDriveBytes(raw?: string | number): string {
  const bytes = typeof raw === "string" ? Number(raw) : (raw ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex] ?? "B"}`;
}

export function driveFileCategory(
  mimeType: string,
): "folder" | "video" | "image" | "audio" | "doc" | "sheet" | "slide" | "pdf" | "file" {
  if (mimeType === FOLDER_MIME_TYPE) return "folder";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType === "application/vnd.google-apps.document") return "doc";
  if (mimeType === "application/vnd.google-apps.spreadsheet") return "sheet";
  if (mimeType === "application/vnd.google-apps.presentation") return "slide";
  if (mimeType === "application/pdf") return "pdf";
  return "file";
}

export function describeDriveActivity(item: DriveActivityItem): {
  action: string;
  targetTitle: string;
  when: string;
} {
  const detail = item.primaryActionDetail ?? {};
  const actionKey = Object.keys(detail)[0] ?? "edit";
  const actionLabels: Record<string, string> = {
    create: "Created",
    edit: "Edited",
    move: "Moved",
    rename: "Renamed",
    delete: "Deleted",
    restore: "Restored",
    permissionChange: "Updated sharing",
    comment: "Commented on",
  };
  const targetTitle = item.targets?.[0]?.driveItem?.title ?? "Untitled item";
  const rawTime = item.timestamp ?? item.timeRange?.endTime ?? "";
  const when = rawTime ? new Date(rawTime).toLocaleString() : "Recent";
  return {
    action: actionLabels[actionKey] ?? "Updated",
    targetTitle,
    when,
  };
}
