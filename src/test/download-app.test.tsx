import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownloadApp } from "@/components/DownloadApp";
import {
  __resetPWAInstallForTests,
  detectAndroidInAppBrowser,
  initPWAInstallListener,
} from "@/lib/pwaInstall";

afterEach(() => {
  __resetPWAInstallForTests();
  cleanup();
  vi.restoreAllMocks();
});

function mockStandalone(matches: boolean) {
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as MediaQueryList);
}

describe("iPhone and Google installation", () => {
  it("offers installation from Google and on iPhone in a browser tab", () => {
    mockStandalone(false);
    render(<DownloadApp />);
    expect(screen.getByRole("button", { name: "Download app from Google" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download app on iPhone" })).toBeTruthy();
  });

  it("triggers the native Google Chrome install prompt when beforeinstallprompt is captured", async () => {
    mockStandalone(false);
    initPWAInstallListener();

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const event = new Event("beforeinstallprompt", { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
    };
    event.prompt = promptMock;
    event.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });

    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);

    render(<DownloadApp />);
    fireEvent.click(screen.getByRole("button", { name: "Download app from Google" }));

    await waitFor(() => expect(promptMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText("Coolerup is on your Home Screen")).toBeTruthy());
  });

  it("opens the Google Chrome install guide clarifying Install vs Create shortcut when no native prompt is ready", () => {
    mockStandalone(false);
    render(<DownloadApp />);
    fireEvent.click(screen.getByRole("button", { name: "Download app from Google" }));
    expect(screen.getByText("Coolerup from Google")).toBeTruthy();
    expect(screen.getByText("3. Tap “Install” (not Create shortcut)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open in Google Chrome" })).toHaveAttribute(
      "href",
      "https://coolerup.lovable.app",
    );
  });

  it("detects Android Google Search App in-app browser so users can hand off to Chrome", () => {
    const spy = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 GSA/15.20.38.29.arm64",
      );
    expect(detectAndroidInAppBrowser()).toBe(true);
    spy.mockRestore();
  });

  it("configures WebAPK-ready manifests with screenshots, launch_handler, and root-scoped SW registration", () => {
    const rootDir = resolve(__dirname, "../..");
    for (const file of ["public/manifest.json", "public/manifest.webmanifest"]) {
      const manifest = JSON.parse(readFileSync(resolve(rootDir, file), "utf8")) as {
        prefer_related_applications?: boolean;
        launch_handler?: { client_mode?: string[] };
        screenshots?: Array<{ form_factor?: string; sizes?: string }>;
      };
      expect(manifest.prefer_related_applications).toBe(false);
      expect(manifest.launch_handler?.client_mode).toContain("focus-existing");
      expect(manifest.screenshots?.length).toBeGreaterThanOrEqual(3);
      expect(manifest.screenshots?.[0]?.form_factor).toBe("narrow");
    }

    const rootTsx = readFileSync(resolve(rootDir, "src/routes/__root.tsx"), "utf8");
    expect(rootTsx).toContain('navigator.serviceWorker.register("/sw.js", { scope: "/" })');
    expect(rootTsx).not.toMatch(
      /if\s*\(!import\.meta\.env\.PROD\)\s*return;\s*if\s*\(typeof navigator/,
    );
  });

  it("does not offer installation when already running from the app icon", async () => {
    mockStandalone(true);
    render(<DownloadApp />);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Download app on iPhone" })).toBeNull(),
    );
    expect(screen.queryByRole("button", { name: "Download app from Google" })).toBeNull();
  });
});
