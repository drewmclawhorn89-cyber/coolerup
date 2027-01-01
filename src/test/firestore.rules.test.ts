import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BLUEPRINT_LIMITS,
  sanitizeNoteTags,
  validateBookmarkInput,
  validateNoteInput,
} from "@/lib/cloudSync";
import { OperationType } from "@/lib/firebase";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Firestore security rules, blueprint synchronicity, and SDK setup", () => {
  const rules = read("firestore.rules");
  const blueprint = JSON.parse(read("firebase-blueprint.json")) as {
    entities: Record<
      string,
      {
        properties: Record<
          string,
          { maxLength?: number; minLength?: number; pattern?: string; enum?: string[] }
        >;
        required?: string[];
      }
    >;
    firestore: Record<string, { schema: { $ref: string } }>;
  };
  const spec = read("security_spec.md");
  const config = JSON.parse(read("firebase-applet-config.json")) as {
    projectId: string;
    firestoreDatabaseId: string;
  };

  it("configures Firestore explicitly with gen-lang-client-0939001673 and provisioned database ID", () => {
    expect(config.projectId).toBe("gen-lang-client-0939001673");
    expect(config.firestoreDatabaseId).toBeTruthy();

    const firebaseLib = read("src/lib/firebase.ts");
    expect(firebaseLib).toContain("getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)");
    expect(firebaseLib).toContain('getDocFromServer(doc(db, "test", "connection"))');
    expect(firebaseLib).toContain("handleFirestoreError");
    expect(OperationType.CREATE).toBe("create");
    expect(OperationType.UPDATE).toBe("update");
    expect(OperationType.DELETE).toBe("delete");
    expect(OperationType.LIST).toBe("list");
    expect(OperationType.GET).toBe("get");
    expect(OperationType.WRITE).toBe("write");
  });

  it("defines a complete match block for every collection declared in firebase-blueprint.json", () => {
    expect(rules).toContain("rules_version = '2';");
    expect(rules).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;/);

    const expectedMatches = [
      "match /admins/{adminId}",
      "match /users/{userId}",
      "match /private/{docId}",
      "match /notes/{noteId}",
      "match /bookmarks/{bookmarkId}",
    ];
    for (const block of expectedMatches) {
      expect(rules).toContain(block);
    }
    expect(Object.keys(blueprint.firestore)).toEqual([
      "/users/{userId}",
      "/users/{userId}/private/{docId}",
      "/users/{userId}/notes/{noteId}",
      "/users/{userId}/bookmarks/{bookmarkId}",
      "/admins/{adminId}",
    ]);
  });

  it("enforces all Dirty Dozen adversarial defenses in firestore.rules and security_spec.md", () => {
    for (let i = 1; i <= 12; i += 1) {
      expect(spec).toContain(`| ${i} |`);
    }

    expect(rules).toContain("incoming().uid == request.auth.uid");
    expect(rules).toContain("incoming().ownerId == request.auth.uid");
    expect(rules).toContain("incoming().role == 'member'");
    expect(rules).toContain("incoming().role == existing().role");
    expect(rules).toContain("data.keys().hasAll(");
    expect(rules).toContain("data.keys().hasOnly(");
    expect(rules).toContain("incoming().diff(existing()).affectedKeys().hasOnly(");
    expect(rules).toContain("request.auth.token.email_verified == true");
    expect(rules).toContain("match /private/{docId}");
    expect(rules).not.toMatch(/allow\s+read\s*:\s*if\s+isSignedIn\(\)\s*;/);
    expect(rules).toContain("allow list: if isSignedIn() && existing().uid == request.auth.uid;");
    expect(rules).toContain(
      "allow list: if isSignedIn() &&\n          existing().ownerId == request.auth.uid &&\n          existing().ownerId == userId;",
    );
    expect(rules).toContain("isValidId(userId)");
    expect(rules).toContain("isValidId(noteId)");
    expect(rules).toContain("isValidId(bookmarkId)");
    expect(rules).toContain("data.body.size() <= 2000");
    expect(rules).toContain("data.tags is list && data.tags.size() <= 5");
    expect(rules).toContain("data.url.size() <= 500");
    expect(rules).toContain("incoming().createdAt == request.time");
    expect(rules).toContain("incoming().updatedAt == request.time");
    expect(rules).toContain("existing().status != 'archived'");
    expect(rules).toContain("incoming().ownerId == existing().ownerId");
    expect(rules).toContain("incoming().createdAt == existing().createdAt");
    expect(rules).toContain("hasValidParentUser(userId)");
  });

  it("synchronizes client validation limits verbatim with firebase-blueprint.json", () => {
    const noteProps = blueprint.entities["CloudNote"]?.properties;
    const bmProps = blueprint.entities["CloudBookmark"]?.properties;
    expect(noteProps?.["title"]?.maxLength).toBe(BLUEPRINT_LIMITS.NOTE_TITLE_MAX);
    expect(noteProps?.["body"]?.maxLength).toBe(BLUEPRINT_LIMITS.NOTE_BODY_MAX);
    expect(noteProps?.["status"]?.enum).toEqual([...BLUEPRINT_LIMITS.NOTE_STATUSES]);
    expect(bmProps?.["title"]?.maxLength).toBe(BLUEPRINT_LIMITS.BOOKMARK_TITLE_MAX);
    expect(bmProps?.["url"]?.maxLength).toBe(BLUEPRINT_LIMITS.BOOKMARK_URL_MAX);
    expect(bmProps?.["note"]?.maxLength).toBe(BLUEPRINT_LIMITS.BOOKMARK_NOTE_MAX);
    expect(bmProps?.["source"]?.enum).toEqual([...BLUEPRINT_LIMITS.BOOKMARK_SOURCES]);

    expect(sanitizeNoteTags("one, two, three, four, five, six")).toHaveLength(5);
    expect(() =>
      validateNoteInput({ title: "  ", body: "hi", status: "draft", tags: [] }),
    ).toThrow();
    expect(() =>
      validateBookmarkInput({
        title: "Clip",
        url: "javascript:alert(1)",
        note: "",
        source: "web",
        pinned: false,
      }),
    ).toThrow();

    const cleanNote = validateNoteInput({
      title: "Shoot checklist",
      body: "Mic check",
      status: "ready",
      tags: ["gear", "audio"],
    });
    expect(cleanNote).toEqual({
      title: "Shoot checklist",
      body: "Mic check",
      status: "ready",
      tags: ["gear", "audio"],
    });
  });

  it("gates Firestore queries on auth readiness and uses bounded limits in cloudSync.ts", () => {
    const cloudSync = read("src/lib/cloudSync.ts");
    expect(cloudSync).toContain("limit(BLUEPRINT_LIMITS.QUERY_PAGE_LIMIT)");
    expect(cloudSync).toContain("handleFirestoreError");
    expect(cloudSync).toContain("serverTimestamp()");

    const cloudRoute = read("src/routes/cloud.tsx");
    expect(cloudRoute).toContain("if (!authReady || !user)");
  });
});
