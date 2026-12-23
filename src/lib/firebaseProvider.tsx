import {
  Component,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import type { User } from "firebase/auth";
import {
  onFirebaseAuthChange,
  signInWithFirebaseGoogle,
  signOutFirebase,
  testFirestoreConnection,
} from "@/lib/firebase";
import { syncFirebaseUserProfile } from "@/lib/firebaseData";

export type FirebaseContextValue = {
  authReady: boolean;
  firebaseUser: User | null;
  signInWithGoogle: () => Promise<User>;
  signOut: () => Promise<void>;
};

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);

  useEffect(() => {
    void testFirestoreConnection();
    const unsubscribe = onFirebaseAuthChange((user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void syncFirebaseUserProfile(user).catch((err) => {
          console.error("Failed to sync Firebase user profile:", err);
        });
      }
    });
    return unsubscribe;
  }, []);

  const value = useMemo<FirebaseContextValue>(
    () => ({
      authReady,
      firebaseUser,
      signInWithGoogle: signInWithFirebaseGoogle,
      signOut: signOutFirebase,
    }),
    [authReady, firebaseUser],
  );

  return (
    <FirestoreErrorBoundary>
      <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>
    </FirestoreErrorBoundary>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error("useFirebase must be used within <FirebaseProvider>");
  }
  return ctx;
}

export function useOptionalFirebase(): FirebaseContextValue | null {
  return useContext(FirebaseContext);
}

type ErrorBoundaryState = {
  hasError: boolean;
  message: string | null;
};

export class FirestoreErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    message: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Unexpected application error",
    };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("FirestoreErrorBoundary caught error:", error, info.componentStack);
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendlyDetail = "Something went wrong while communicating with Firebase.";
    if (this.state.message) {
      try {
        const parsed = JSON.parse(this.state.message) as { operationType?: string; path?: string };
        if (parsed.operationType) {
          friendlyDetail = `Unable to complete ${parsed.operationType}${parsed.path ? ` on ${parsed.path}` : ""}. Please verify your sign-in status and permissions.`;
        }
      } catch {
        friendlyDetail = this.state.message;
      }
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
        <div className="max-w-md rounded-2xl border border-border bg-card p-6 text-center shadow-lg">
          <h2 className="text-lg font-semibold">Connection or Permission Issue</h2>
          <p className="mt-2 text-sm text-muted-foreground">{friendlyDetail}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: null })}
            className="mt-4 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
}
