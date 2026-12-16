// Phone login uses free Firebase Authentication Phone (10 SMS/day free).
// Firebase SDK modules are loaded dynamically so initial page load on `/`
// pays zero download/parse cost unless Phone Auth or Firestore is actually active.
import type { FirebaseApp } from "firebase/app";
import type {
  Auth,
  ConfirmationResult,
  RecaptchaVerifier,
  User as FirebaseUser,
} from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import firebaseAppletConfig from "../../firebase-applet-config.json";

export type FirebasePhoneConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  firestoreDatabaseId?: string;
};

export type FirebasePhoneError = {
  code?: string | undefined;
  message: string;
};

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const FB_PHONE_SESSION_FLAG = "coolerup:fb-phone-active";

// Public Firebase web config loaded from firebase-applet-config.json (overridable via VITE_*).
const FIREBASE_DEFAULTS: Record<string, string> = {
  VITE_FIREBASE_API_KEY: firebaseAppletConfig.apiKey || "AIzaSyCFhH-JLAmkx0mCtUO7Bj2PXCr_XaWuOOI",
  VITE_FIREBASE_AUTH_DOMAIN: firebaseAppletConfig.authDomain || "coolerup-95946.firebaseapp.com",
  VITE_FIREBASE_PROJECT_ID: firebaseAppletConfig.projectId || "coolerup-95946",
  VITE_FIREBASE_STORAGE_BUCKET:
    firebaseAppletConfig.storageBucket || "coolerup-95946.firebasestorage.app",
  VITE_FIREBASE_MESSAGING_SENDER_ID: firebaseAppletConfig.messagingSenderId || "52316688457",
  VITE_FIREBASE_APP_ID: firebaseAppletConfig.appId || "1:52316688457:web:300831d4b76c1175d26f98",
  VITE_FIREBASE_MEASUREMENT_ID: firebaseAppletConfig.measurementId || "G-2LR4EWJ3DM",
  VITE_FIREBASE_FIRESTORE_DATABASE_ID:
    firebaseAppletConfig.firestoreDatabaseId ||
    "ai-studio-coolerup-cb23dc12-2877-4aed-b1e4-2c238632ccae",
};

function readEnv(key: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[key];
  const v = typeof value === "string" ? value.trim() : "";
  return v || FIREBASE_DEFAULTS[key] || "";
}

export function getFirebasePhoneConfig(): FirebasePhoneConfig | null {
  const apiKey = readEnv("VITE_FIREBASE_API_KEY");
  const authDomain = readEnv("VITE_FIREBASE_AUTH_DOMAIN");
  const projectId = readEnv("VITE_FIREBASE_PROJECT_ID");

  if (!apiKey || !authDomain || !projectId) return null;

  const appId = readEnv("VITE_FIREBASE_APP_ID");
  const storageBucket = readEnv("VITE_FIREBASE_STORAGE_BUCKET");
  const messagingSenderId = readEnv("VITE_FIREBASE_MESSAGING_SENDER_ID");
  const measurementId = readEnv("VITE_FIREBASE_MEASUREMENT_ID");
  const firestoreDatabaseId = readEnv("VITE_FIREBASE_FIRESTORE_DATABASE_ID");

  return {
    apiKey,
    authDomain,
    projectId,
    ...(appId ? { appId } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(measurementId ? { measurementId } : {}),
    ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
  };
}

export function getFirestoreDatabaseId(): string {
  return (
    readEnv("VITE_FIREBASE_FIRESTORE_DATABASE_ID") ||
    firebaseAppletConfig.firestoreDatabaseId ||
    "(default)"
  );
}

export function isFirebaseConfigured(): boolean {
  return getFirebasePhoneConfig() !== null;
}

export function getFirebaseConfigSummary(): {
  configured: boolean;
  projectId: string | null;
  authDomain: string | null;
} {
  const cfg = getFirebasePhoneConfig();
  if (!cfg) {
    return { configured: false, projectId: null, authDomain: null };
  }
  return {
    configured: true,
    projectId: cfg.projectId,
    authDomain: cfg.authDomain,
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let connectionTested = false;
let activeVerifier: RecaptchaVerifier | null = null;
let appLoadPromise: Promise<FirebaseApp | null> | null = null;
let authLoadPromise: Promise<Auth | null> | null = null;
let dbLoadPromise: Promise<Firestore | null> | null = null;
const authStateCallbacks = new Set<(user: FirebaseUser | null) => void>();
let authListenerAttached = false;

function hasStoredFirebasePhoneHint(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.localStorage.getItem(FB_PHONE_SESSION_FLAG) === "1") return true;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("firebase:authUser:")) return true;
    }
  } catch {
    /* ignore storage restrictions */
  }
  return false;
}

function markFirebasePhoneHint(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (active) window.localStorage.setItem(FB_PHONE_SESSION_FLAG, "1");
    else window.localStorage.removeItem(FB_PHONE_SESSION_FLAG);
  } catch {
    /* ignore */
  }
}

export function markFirebaseSessionActive(active: boolean): void {
  markFirebasePhoneHint(active);
}

export function getFirebaseApp(): FirebaseApp | null {
  return cachedApp;
}

export function getFirebaseAuth(): Auth | null {
  return cachedAuth;
}

export function getFirebaseDb(): Firestore | null {
  return cachedDb;
}

export async function ensureFirebaseApp(): Promise<FirebaseApp | null> {
  if (typeof window === "undefined") return null;
  if (cachedApp) return cachedApp;
  const cfg = getFirebasePhoneConfig();
  if (!cfg) return null;
  if (!appLoadPromise) {
    appLoadPromise = import("firebase/app")
      .then(({ getApp, getApps, initializeApp }) => {
        cachedApp = getApps().length > 0 ? getApp() : initializeApp(cfg);
        return cachedApp;
      })
      .catch(() => null)
      .finally(() => {
        appLoadPromise = null;
      });
  }
  return appLoadPromise;
}

export async function ensureFirebaseAuth(): Promise<Auth | null> {
  if (cachedAuth) return cachedAuth;
  if (!authLoadPromise) {
    authLoadPromise = (async () => {
      const app = await ensureFirebaseApp();
      if (!app) return null;
      const { getAuth, onAuthStateChanged } = await import("firebase/auth");
      cachedAuth = getAuth(app);
      if (!authListenerAttached) {
        authListenerAttached = true;
        onAuthStateChanged(
          cachedAuth,
          (user) => {
            markFirebasePhoneHint(Boolean(user));
            for (const fn of authStateCallbacks) fn(user);
          },
          () => {
            for (const fn of authStateCallbacks) fn(null);
          },
        );
      }
      return cachedAuth;
    })()
      .catch(() => null)
      .finally(() => {
        authLoadPromise = null;
      });
  }
  return authLoadPromise;
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): FirestoreErrorInfo {
  const currentUser = getFirebaseAuth()?.currentUser;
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
          providerId: provider.providerId,
          email: provider.email,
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

export async function testFirestoreConnection(db: Firestore): Promise<void> {
  if (connectionTested || import.meta.env.MODE === "test") return;
  connectionTested = true;
  try {
    const { doc, getDocFromServer } = await import("firebase/firestore");
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

export async function ensureFirebaseDb(): Promise<Firestore | null> {
  if (cachedDb) return cachedDb;
  if (!dbLoadPromise) {
    dbLoadPromise = (async () => {
      const app = await ensureFirebaseApp();
      if (!app) return null;
      const { getFirestore } = await import("firebase/firestore");
      const databaseId = getFirestoreDatabaseId();
      cachedDb =
        databaseId && databaseId !== "(default)"
          ? getFirestore(app, databaseId)
          : getFirestore(app);
      void testFirestoreConnection(cachedDb);
      return cachedDb;
    })()
      .catch(() => null)
      .finally(() => {
        dbLoadPromise = null;
      });
  }
  return dbLoadPromise;
}

export function clearFirebaseRecaptcha(container?: HTMLElement | null): void {
  if (activeVerifier) {
    try {
      activeVerifier.clear();
    } catch {
      // Ignore already-cleared widget errors during unmount/retry.
    }
    activeVerifier = null;
  }
  if (container) {
    container.innerHTML = "";
  }
}

function toFirebaseError(err: unknown, fallback: string): FirebasePhoneError {
  if (err && typeof err === "object") {
    const code = "code" in err && typeof err.code === "string" ? err.code : undefined;
    const message =
      "message" in err && typeof err.message === "string" && err.message.trim()
        ? err.message
        : fallback;
    return { code, message };
  }
  return { message: fallback };
}

export async function sendFirebasePhoneCode(
  phoneNumber: string,
  container: HTMLElement,
): Promise<
  | { confirmation: ConfirmationResult; error?: undefined }
  | { confirmation?: undefined; error: FirebasePhoneError }
> {
  const auth = await ensureFirebaseAuth();
  if (!auth) {
    return {
      error: {
        code: "firebase/not-configured",
        message: "Firebase Phone Auth is not configured in environment variables.",
      },
    };
  }

  clearFirebaseRecaptcha(container);
  try {
    const { RecaptchaVerifier, signInWithPhoneNumber } = await import("firebase/auth");
    const verifier = new RecaptchaVerifier(auth, container, { size: "invisible" });
    activeVerifier = verifier;
    const confirmation = await signInWithPhoneNumber(auth, phoneNumber, verifier);
    return { confirmation };
  } catch (err) {
    clearFirebaseRecaptcha(container);
    return { error: toFirebaseError(err, "Couldn't send verification text") };
  }
}

export async function confirmFirebasePhoneCode(
  confirmation: ConfirmationResult,
  code: string,
): Promise<
  { user: FirebaseUser; error?: undefined } | { user?: undefined; error: FirebasePhoneError }
> {
  try {
    const cred = await confirmation.confirm(code);
    markFirebasePhoneHint(true);
    clearFirebaseRecaptcha();
    return { user: cred.user };
  } catch (err) {
    return { error: toFirebaseError(err, "Invalid verification code") };
  }
}

export function onFirebasePhoneUserChange(cb: (user: FirebaseUser | null) => void): () => void {
  if (typeof window === "undefined" || !isFirebaseConfigured()) {
    cb(null);
    return () => {};
  }

  let cancelled = false;
  authStateCallbacks.add(cb);

  if (cachedAuth || hasStoredFirebasePhoneHint()) {
    if (cachedAuth) {
      cb(cachedAuth.currentUser ?? null);
    }
    void ensureFirebaseAuth().then((auth) => {
      if (!cancelled && !auth) cb(null);
    });
  } else {
    cb(null);
    if (
      import.meta.env.MODE !== "test" &&
      typeof indexedDB !== "undefined" &&
      typeof indexedDB.databases === "function"
    ) {
      window.setTimeout(() => {
        if (cancelled) return;
        indexedDB
          .databases()
          .then((dbs) => {
            if (!cancelled && dbs.some((d) => d.name === "firebaseLocalStorageDb")) {
              void ensureFirebaseAuth();
            }
          })
          .catch(() => {});
      }, 1500);
    }
  }

  return () => {
    cancelled = true;
    authStateCallbacks.delete(cb);
  };
}

export async function signInWithFirebaseGoogle(): Promise<
  { user: FirebaseUser; error?: undefined } | { user?: undefined; error: FirebasePhoneError }
> {
  const auth = await ensureFirebaseAuth();
  if (!auth) {
    return {
      error: {
        code: "firebase/not-configured",
        message: "Firebase Google sign-in is unavailable in this environment.",
      },
    };
  }

  try {
    const { GoogleAuthProvider, signInWithPopup } = await import("firebase/auth");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    const cred = await signInWithPopup(auth, provider);
    markFirebasePhoneHint(true);
    return { user: cred.user };
  } catch (err) {
    const fbErr = toFirebaseError(err, "Google sign-in failed");
    if (
      fbErr.code === "auth/popup-closed-by-user" ||
      fbErr.code === "auth/cancelled-popup-request"
    ) {
      return { error: { code: fbErr.code, message: "Google sign-in was cancelled" } };
    }
    return { error: fbErr };
  }
}

export async function signInWithFirebaseOAuth(
  providerId: "apple.com" | "microsoft.com",
): Promise<
  { user: FirebaseUser; error?: undefined } | { user?: undefined; error: FirebasePhoneError }
> {
  const label = providerId === "apple.com" ? "Apple" : "Microsoft";
  const auth = await ensureFirebaseAuth();
  if (!auth) {
    return {
      error: {
        code: "firebase/not-configured",
        message: `Firebase ${label} sign-in is unavailable in this environment.`,
      },
    };
  }

  try {
    const { OAuthProvider, signInWithPopup } = await import("firebase/auth");
    const provider = new OAuthProvider(providerId);
    if (providerId === "apple.com") {
      provider.addScope("email");
      provider.addScope("name");
    }
    const cred = await signInWithPopup(auth, provider);
    markFirebasePhoneHint(true);
    return { user: cred.user };
  } catch (err) {
    const fbErr = toFirebaseError(err, `${label} sign-in failed`);
    if (
      fbErr.code === "auth/popup-closed-by-user" ||
      fbErr.code === "auth/cancelled-popup-request"
    ) {
      return { error: { code: fbErr.code, message: `${label} sign-in was cancelled` } };
    }
    if (fbErr.code === "auth/operation-not-allowed") {
      return {
        error: {
          code: fbErr.code,
          message: `${label} sign-in is not enabled in Firebase Console yet.`,
        },
      };
    }
    return { error: fbErr };
  }
}

export async function signOutFirebasePhone(): Promise<void> {
  markFirebasePhoneHint(false);
  const auth = cachedAuth ?? (hasStoredFirebasePhoneHint() ? await ensureFirebaseAuth() : null);
  if (!auth) return;
  try {
    const { signOut } = await import("firebase/auth");
    await signOut(auth);
  } catch {
    // Best-effort sign-out so session cleanup still completes.
  }
}
