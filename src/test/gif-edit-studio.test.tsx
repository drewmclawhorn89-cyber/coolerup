import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditGifStudio } from "@/components/EditGifStudio";
import type { GifRow } from "@/lib/gif";

const mockUpdateGif = vi.fn();
const mockCreateGif = vi.fn();
const mockFetchAndDecodeGif = vi.fn();

vi.mock("@/lib/gif", async () => {
  const actual = await vi.importActual<typeof import("@/lib/gif")>("@/lib/gif");
  return {
    ...actual,
    updateGif: (...args: unknown[]) => mockUpdateGif(...args),
    createGif: (...args: unknown[]) => mockCreateGif(...args),
  };
});

vi.mock("@/lib/gifEdit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/gifEdit")>("@/lib/gifEdit");
  return {
    ...actual,
    fetchAndDecodeGif: (...args: unknown[]) => mockFetchAndDecodeGif(...args),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "drew@example.com" },
    handle: "drew",
  }),
}));

describe("EditGifStudio renaming", () => {
  const sampleGif: GifRow = {
    id: "gif-1",
    user_id: "user-1",
    gif_url: "https://example.supabase.co/storage/v1/object/public/gifs/user-1/clip.gif",
    title: "Old Reaction",
    is_public: true,
    source_video_id: null,
    use_count: 0,
    created_at: "2026-12-14T00:00:00Z",
    username: "drew",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchAndDecodeGif.mockResolvedValue({
      width: 100,
      height: 100,
      frames: [{ pixels: new Uint8ClampedArray(100 * 100 * 4), delayMs: 80 }],
      totalDurationMs: 80,
    });
    mockUpdateGif.mockImplementation(async ({ gif, title }: { gif: GifRow; title: string }) => ({
      ...gif,
      title,
    }));
  });

  it("shows the GIF name input immediately on open and saves the updated name", async () => {
    const onSaved = vi.fn();
    render(<EditGifStudio gif={sampleGif} onSaved={onSaved} />);

    const nameInput = screen.getByLabelText("GIF name") as HTMLInputElement;
    expect(nameInput).toBeInTheDocument();
    expect(nameInput.value).toBe("Old Reaction");

    fireEvent.change(nameInput, { target: { value: "Victory Dance" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => {
      expect(mockUpdateGif).toHaveBeenCalledWith(
        expect.objectContaining({
          gif: sampleGif,
          userId: "user-1",
          title: "Victory Dance",
          blob: null,
        }),
      );
    });
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: "gif-1", title: "Victory Dance" }),
      "updated",
    );
  });
});
