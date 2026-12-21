// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  searchParams: {} as { q?: string; url?: string },
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.searchParams,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, handle: null, signIn: vi.fn() }),
}));

vi.mock("@/lib/coolerupBrowser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/coolerupBrowser")>();
  return {
    ...actual,
    listBookmarks: vi.fn(async () => []),
    saveHistory: vi.fn(async () => {}),
    addBookmark: vi.fn(async () => true),
  };
});

const { CoolerupBrowser } = await import("@/components/CoolerupBrowser");

afterEach(() => {
  cleanup();
  mocks.searchParams = {};
  mocks.navigate.mockClear();
});

describe("Google running as the web browser", () => {
  it("wires /browser/ route to CoolerupBrowser instead of the Chrome-only placeholder", () => {
    const routeSrc = readFileSync(resolve(process.cwd(), "src/routes/browser.index.tsx"), "utf8");
    expect(routeSrc).toContain("CoolerupBrowser");
    expect(routeSrc).not.toContain("ChromeBrowser");
  });

  it("loads live Google directly in the browser frame and runs Google searches inside it", async () => {
    const { act } = await import("@testing-library/react");
    render(<CoolerupBrowser />);
    await act(async () => {
      await Promise.resolve();
    });

    const initialFrame = screen.getByTitle("Google — Coolerup Browser") as HTMLIFrameElement;
    expect(initialFrame).toBeTruthy();
    expect(initialFrame.getAttribute("src")).toBe("https://www.google.com/webhp?igu=1");

    const input = screen.getByLabelText("Search Google or type a URL") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "golden retriever puppies" } });
    fireEvent.submit(input.closest("form")!);

    const updatedFrame = screen.getByTitle("Google — Coolerup Browser") as HTMLIFrameElement;
    expect(updatedFrame.getAttribute("src")).toBe(
      "https://www.google.com/search?igu=1&safe=active&q=golden%20retriever%20puppies",
    );
  });

  it("keeps Open in Chrome and regular-browser fallback controls accessible", async () => {
    const { act } = await import("@testing-library/react");
    render(<CoolerupBrowser />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByRole("button", { name: "Open in Chrome" }).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(
      screen.getAllByRole("link", { name: "Open in regular browser" }).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
