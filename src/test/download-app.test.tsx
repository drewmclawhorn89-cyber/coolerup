import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownloadApp } from "@/components/DownloadApp";
import { __resetPWAInstallForTests, initPWAInstallListener } from "@/lib/pwaInstall";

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

  it("opens the Google Chrome install guide when no native prompt is ready", () => {
    mockStandalone(false);
    render(<DownloadApp />);
    fireEvent.click(screen.getByRole("button", { name: "Download app from Google" }));
    expect(screen.getByText("Coolerup from Google")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open in Google Chrome" })).toHaveAttribute(
      "href",
      "https://coolerup.lovable.app",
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
