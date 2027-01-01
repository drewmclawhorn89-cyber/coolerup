import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeDriveActivity,
  DriveAuthError,
  driveFileCategory,
  FOLDER_MIME_TYPE,
  formatDriveBytes,
  GOOGLE_DRIVE_SCOPES,
  listDriveFiles,
  renameDriveFile,
} from "@/lib/googleDrive";

const root = resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

describe("Google Drive integration", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("configures all 13 requested Google Drive scopes and matches project gen-lang-client-0939001673", () => {
    const config = JSON.parse(read("firebase-applet-config.json")) as { projectId: string };
    expect(config.projectId).toBe("gen-lang-client-0939001673");

    expect(GOOGLE_DRIVE_SCOPES).toHaveLength(13);
    for (const scope of [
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
    ]) {
      expect(GOOGLE_DRIVE_SCOPES).toContain(scope);
    }
  });

  it("never stores OAuth tokens in localStorage or sessionStorage and requires confirmation before mutations", () => {
    const driveLib = read("src/lib/googleDrive.ts");
    expect(driveLib).not.toContain("localStorage");
    expect(driveLib).not.toContain("sessionStorage");

    const driveRoute = read("src/routes/drive.tsx");
    expect(driveRoute).toContain("Sign in with Google");
    expect(driveRoute).toContain("Move to Google Drive Trash?");
    expect(driveRoute).toContain("Permanently delete from Google Drive?");
    expect(driveRoute).toContain("Confirm rename in Google Drive");
    expect(driveRoute).not.toContain("window.confirm");
    expect(driveRoute).not.toContain("window.alert");
  });

  it("sends Bearer token when listing Drive files and throws DriveAuthError on 401", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ files: [{ id: "f1", name: "Clip.mp4", mimeType: "video/mp4" }] }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: "Invalid" } }), { status: 401 }),
      );

    const result = await listDriveFiles("test-access-token", { filter: "media" });
    expect(result.files).toHaveLength(1);
    expect(result.files[0]?.name).toBe("Clip.mp4");

    const firstCallInit = fetchMock.mock.calls[0]?.[1];
    const headers = new Headers(firstCallInit?.headers);
    expect(headers.get("Authorization")).toBe("Bearer test-access-token");

    await expect(renameDriveFile("expired-token", "f1", "New.mp4")).rejects.toBeInstanceOf(
      DriveAuthError,
    );
  });

  it("formats file sizes, categorizes MIME types, and summarizes activity items", () => {
    expect(formatDriveBytes("0")).toBe("0 B");
    expect(formatDriveBytes(1536)).toBe("1.5 KB");
    expect(formatDriveBytes(10 * 1024 * 1024)).toBe("10 MB");

    expect(driveFileCategory(FOLDER_MIME_TYPE)).toBe("folder");
    expect(driveFileCategory("video/mp4")).toBe("video");
    expect(driveFileCategory("image/png")).toBe("image");
    expect(driveFileCategory("application/vnd.google-apps.document")).toBe("doc");

    const summary = describeDriveActivity({
      primaryActionDetail: { rename: {} },
      targets: [{ driveItem: { title: "Holiday Reel.mp4" } }],
      timestamp: "2026-12-31T12:00:00Z",
    });
    expect(summary.action).toBe("Renamed");
    expect(summary.targetTitle).toBe("Holiday Reel.mp4");
  });
});
