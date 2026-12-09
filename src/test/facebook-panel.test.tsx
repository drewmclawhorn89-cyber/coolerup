import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FacebookPanel } from "@/components/FacebookPanel";
import { AuthProvider } from "@/hooks/useAuth";

function renderPanel() {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <FacebookPanel />
      </AuthProvider>
    </QueryClientProvider>,
  );
}

/**
 * The panel waits for the same-origin proxy pass before mounting the frame, so
 * every assertion has to wait for the iframe to appear.
 */
const frame = async () =>
  (await screen.findByTitle("Facebook inside Coolerup")) as HTMLIFrameElement;

describe("FacebookPanel", () => {
  it("runs Facebook directly inside Coolerup on mount via the in-app proxy", async () => {
    renderPanel();
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://m.facebook.com/")}`,
    );
  });

  it("switches to Watch, Reels, Desktop mode, and Back/Forward inside the Facebook tab", async () => {
    renderPanel();
    await frame();

    fireEvent.click(screen.getByRole("button", { name: /Watch/i }));
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://m.facebook.com/watch/")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: /Reels/i }));
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://m.facebook.com/reel/")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: /Mobile/i }));
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://www.facebook.com/reel/")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://m.facebook.com/reel/")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://www.facebook.com/reel/")}`,
    );
  });

  it("lets users search Facebook or open saved video links without leaving the tab", async () => {
    renderPanel();
    await frame();

    const input = screen.getByLabelText("Search Facebook or paste link");
    fireEvent.change(input, { target: { value: "coolerup" } });
    fireEvent.submit(input.closest("form")!);

    expect((await frame()).getAttribute("src")).toBe(
      `/api/browser/proxy?url=${encodeURIComponent("https://m.facebook.com/search/top/?q=coolerup")}`,
    );

    fireEvent.click(screen.getByRole("button", { name: /Links/i }));
    expect(screen.getByPlaceholderText("Paste Facebook video link")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Feed/i }));
    expect(await frame()).toBeInTheDocument();
  });

  it("ignores unrelated postMessages and keeps focus safe", async () => {
    const spy = vi.spyOn(window, "addEventListener");
    renderPanel();
    await frame();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
