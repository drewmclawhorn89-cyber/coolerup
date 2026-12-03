import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownloadApp } from "@/components/DownloadApp";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("iPhone installation", () => {
  it("offers installation in a browser tab", () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
    render(<DownloadApp />);
    expect(screen.getByRole("button", { name: "Download app on iPhone" })).toBeTruthy();
  });

  it("does not offer installation when already running from the app icon", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
    render(<DownloadApp />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Download app on iPhone" })).toBeNull());
  });
});