import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from "firebase/auth";
import { doc, getDocFromServer, getFirestore, type Firestore } from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db: Firestore = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth: Auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

/**
 * Volumetric bounds and regex constraints synchronized with firebase-blueprint.json
 * and firestore.rules so all client payloads stay within rule limits.
 */
export const FIREBASE_SCHEMA_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]+$/,
  handlePattern: /^[a-z0-9._]+$/,
  uidMaxLength: 128,
  docIdMaxLength: 128,
  emailMaxLength: 320,
  displayNameMaxLength: 100,
  photoUrlMaxLength: 1000,
  handleMinLength: 1,
  handleMaxLength: 40,
  videoIdMinLength: 1,
  videoIdMaxLength: 180,
  titleMaxLength: 300,
  creatorMaxLength: 100,
  urlMaxLength: 1000,
  watchRouteIdMaxLength: 180,
  youtubeIdMaxLength: 64,
} as const;

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreProviderInfo {
  providerId: string | null;
  email: string | null;
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | null;
    email: string | null;
    emailVerified: boolean | null;
    isAnonymous: boolean | null;
    tenantId: string | null;
    providerInfo: FirestoreProviderInfo[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  currentUser: User | null = auth.currentUser,
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId ?? null,
          email: provider.email ?? null,
        })) ?? [],
    },
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes("Missing or insufficient permissions") ||
    msg.includes("permission-denied") ||
    msg.includes("PERMISSION_DENIED")
  );
}

let connectionTested = false;

export async function testFirestoreConnection(): Promise<void> {
  if (typeof window === "undefined" || connectionTested) return;
  if (import.meta.env?.MODE === "test") return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

export function clampFirebaseString(value: string | null | undefined, maxLength: number): string {
  if (!value) return "";
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

export function isValidFirebaseId(id: string | null | undefined): id is string {
  return Boolean(
    id &&
    id.length >= 1 &&
    id.length <= FIREBASE_SCHEMA_LIMITS.docIdMaxLength &&
    FIREBASE_SCHEMA_LIMITS.idPattern.test(id),
  );
}

export async function signInWithFirebaseGoogle(): Promise<User> {
  if (typeof window === "undefined") {
    throw new Error("Google sign-in is only available in the browser");
  }
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

/** Always read a fresh token on demand; never persist tokens in localStorage. */
export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  const current = auth.currentUser;
  if (!current) return null;
  return current.getIdToken(forceRefresh);
}

export function onFirebaseAuthChange(callback: (user: User | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  return onAuthStateChanged(auth, callback);
}
