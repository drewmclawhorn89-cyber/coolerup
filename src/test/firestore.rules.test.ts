import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import firebaseAppletConfig from "../../firebase-applet-config.json";
import {
  buildFirestoreErrorInfo,
  FIREBASE_PROJECT_ID,
  FIREBASE_SCHEMA_LIMITS,
  FIRESTORE_DATABASE_ID,
  handleFirestoreError,
  isValidFirebaseId,
  OperationType,
} from "@/lib/firebase";

const ROOT = resolve(__dirname, "../..");
const blueprintRaw = readFileSync(resolve(ROOT, "firebase-blueprint.json"), "utf8");
const blueprint = JSON.parse(blueprintRaw) as {
  entities: Record<
    string,
    {
      title: string;
      description: string;
      type: string;
      properties: Record<
        string,
        {
          type: string;
          maxLength?: number;
          minLength?: number;
          pattern?: string;
          enum?: string[];
        }
      >;
      required?: string[];
    }
  >;
  firestore: Record<string, { schema: string | { $ref: string }; description: string }>;
};
const rulesText = readFileSync(resolve(ROOT, "firestore.rules"), "utf8");
const specText = readFileSync(resolve(ROOT, "security_spec.md"), "utf8");

describe("Firebase config & SDK invariants", () => {
  it("initializes against the provisioned project and explicit database ID", () => {
    expect(FIREBASE_PROJECT_ID).toBe(firebaseAppletConfig.projectId);
    expect(FIRESTORE_DATABASE_ID).toBe(firebaseAppletConfig.firestoreDatabaseId);
    expect(FIRESTORE_DATABASE_ID).not.toBe("(default)");
    expect(FIRESTORE_DATABASE_ID.length).toBeGreaterThan(0);
  });

  it("formats structured FirestoreErrorInfo JSON and rethrows on permission errors", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const info = buildFirestoreErrorInfo(
        new Error("Missing or insufficient permissions"),
        OperationType.GET,
        "users/user-1",
        null,
      );
      expect(info).toEqual({
        error: "Missing or insufficient permissions",
        operationType: OperationType.GET,
        path: "users/user-1",
        authInfo: {
          userId: null,
          email: null,
          emailVerified: null,
          isAnonymous: null,
          tenantId: null,
          providerInfo: [],
        },
      });

      let caught: Error | null = null;
      try {
        handleFirestoreError(
          new Error("Missing or insufficient permissions"),
          OperationType.WRITE,
          "watch_history/doc-1",
        );
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      const parsed = JSON.parse(caught!.message) as { operationType: string; path: string };
      expect(parsed.operationType).toBe("write");
      expect(parsed.path).toBe("watch_history/doc-1");
    } finally {
      spy.mockRestore();
    }
  });

  it("enforces path ID regex bounds before sending documents to Firestore", () => {
    expect(isValidFirebaseId("user_1-abc")).toBe(true);
    expect(isValidFirebaseId("")).toBe(false);
    expect(isValidFirebaseId("bad/slash")).toBe(false);
    expect(isValidFirebaseId("a".repeat(129))).toBe(false);
  });
});

describe("Firebase Blueprint & Dirty Dozen Security Spec", () => {
  it("keeps blueprint entities and TS limits strictly synchronized", () => {
    expect(Object.keys(blueprint.firestore)).toEqual([
      "/admins/{adminId}",
      "/users/{userId}",
      "/user_presence/{presenceId}",
      "/watch_history/{historyId}",
      "/watch_history_settings/{userId}",
    ]);

    expect(blueprint.entities["UserProfile"]?.properties["email"]?.maxLength).toBe(
      FIREBASE_SCHEMA_LIMITS.emailMaxLength,
    );
    expect(blueprint.entities["UserProfile"]?.properties["displayName"]?.maxLength).toBe(
      FIREBASE_SCHEMA_LIMITS.displayNameMaxLength,
    );
    expect(blueprint.entities["UserPresence"]?.properties["handle"]?.maxLength).toBe(
      FIREBASE_SCHEMA_LIMITS.handleMaxLength,
    );
    expect(blueprint.entities["WatchHistoryEntry"]?.properties["title"]?.maxLength).toBe(
      FIREBASE_SCHEMA_LIMITS.titleMaxLength,
    );
    expect(blueprint.entities["WatchHistoryEntry"]?.properties["videoId"]?.maxLength).toBe(
      FIREBASE_SCHEMA_LIMITS.videoIdMaxLength,
    );
  });

  it("documents all Dirty Dozen adversarial payloads in security_spec.md", () => {
    for (let i = 1; i <= 12; i += 1) {
      expect(specText).toContain(`${i}.`);
    }
  });
});

describe("Hardened firestore.rules invariants", () => {
  it("starts with rules_version = '2' and a default-deny catch-all", () => {
    expect(rulesText.trimStart().startsWith("rules_version = '2';")).toBe(true);
    expect(rulesText).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  });

  it("covers every blueprint collection without blanket signed-in reads", () => {
    expect(rulesText).toContain("match /admins/{adminId}");
    expect(rulesText).toContain("match /users/{userId}");
    expect(rulesText).toContain("match /user_presence/{presenceId}");
    expect(rulesText).toContain("match /watch_history/{historyId}");
    expect(rulesText).toContain("match /watch_history_settings/{userId}");

    expect(rulesText).not.toMatch(/allow\s+(read|get|list)\s*:\s*if\s+isSignedIn\(\)\s*;/);
  });

  it("requires email_verified == true, server timestamps, and strict schema validation", () => {
    expect(rulesText).toContain("request.auth.token.email_verified == true");
    expect(rulesText).toContain("request.auth.token.email == 'drewmclawhorn89@gmail.com'");
    expect(rulesText).toContain("incoming().createdAt == request.time");
    expect(rulesText).toContain("incoming().updatedAt == request.time");
    expect(rulesText).toContain("incoming().diff(existing()).affectedKeys().hasOnly");
    expect(rulesText).toContain("data.keys().hasAll");
    expect(rulesText).toContain("data.keys().hasOnly");
  });

  it("never references incoming() or request.resource inside read or delete rules", () => {
    const readDeleteMatches =
      rulesText.match(/allow\s+(?:read|get|list|delete)\s*:[\s\S]*?;/g) ?? [];
    expect(readDeleteMatches.length).toBeGreaterThan(0);
    for (const clause of readDeleteMatches) {
      expect(clause).not.toContain("incoming()");
      expect(clause).not.toContain("request.resource");
    }
  });
});
