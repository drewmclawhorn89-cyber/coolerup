import { beforeEach, describe, expect, it, vi } from "vitest";
import { GIFEncoder, applyPalette, quantize } from "gifenc";
import {
  buildEditedFrameSequence,
  computeOutputDimensions,
  decodeGifBytes,
  defaultGifEditOptions,
  hasVisualChanges,
} from "@/lib/gifEdit";

const mockStorage = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  getPublicUrl: vi.fn((path: string) => ({
    data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/gifs/${path}` },
  })),
}));

const mockDb = vi.hoisted(() => ({
  single: vi.fn(),
  eqCalls: [] as Array<[string, unknown]>,
  updatePayload: null as Record<string, unknown> | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => mockStorage,
    },
    from: () => ({
      update: (payload: Record<string, unknown>) => {
        mockDb.updatePayload = payload;
        const chain = {
          eq: (col: string, val: unknown) => {
            mockDb.eqCalls.push([col, val]);
            return chain;
          },
          select: () => ({
            single: () => mockDb.single(),
          }),
        };
        return chain;
      },
    }),
  },
}));

import { updateGif } from "@/lib/gif";

function buildTestGif(
  width: number,
  height: number,
  frameColors: Array<[number, number, number]>,
): Uint8Array {
  const gif = GIFEncoder();
  for (const [r, g, b] of frameColors) {
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
    const palette = quantize(rgba, 16, { format: "rgb565" });
    const index = applyPalette(rgba, palette, "rgb565");
    gif.writeFrame(index, width, height, { palette, delay: 100 });
  }
  gif.finish();
  return gif.bytes();
}

describe("gifEdit decoding & editing helpers", () => {
  it("decodes a real multi-frame animated GIF with dimensions, delays, and pixel colors", () => {
    const bytes = buildTestGif(4, 3, [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
    ]);

    const decoded = decodeGifBytes(bytes);

    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(3);
    expect(decoded.frames).toHaveLength(3);
    expect(decoded.frames[0]!.delayMs).toBe(100);
    // Frame 0 red pixel
    expect(decoded.frames[0]!.pixels[0]).toBeGreaterThan(240);
    expect(decoded.frames[0]!.pixels[1]).toBeLessThan(16);
    // Frame 1 green pixel
    expect(decoded.frames[1]!.pixels[1]).toBeGreaterThan(240);
    // Frame 2 blue pixel
    expect(decoded.frames[2]!.pixels[2]).toBeGreaterThan(240);
  });

  it("trims, reverses, boomerangs, and scales delay by playback speed", () => {
    const frames = [0, 1, 2, 3, 4].map((n) => ({
      pixels: new Uint8ClampedArray([n]),
      delayMs: 100,
    }));

    const reversed = buildEditedFrameSequence(frames, {
      startFrame: 1,
      endFrame: 3,
      direction: "reverse",
      speed: 2,
    });
    expect(reversed.map((f) => f.pixels[0])).toEqual([3, 2, 1]);
    expect(reversed[0]!.delayMs).toBe(50);

    const boomerang = buildEditedFrameSequence(frames, {
      startFrame: 1,
      endFrame: 4,
      direction: "boomerang",
      speed: 0.5,
    });
    expect(boomerang.map((f) => f.pixels[0])).toEqual([1, 2, 3, 4, 3, 2]);
    expect(boomerang[0]!.delayMs).toBe(200);
  });

  it("caps long boomerang sequences at 60 frames", () => {
    const frames = Array.from({ length: 50 }, (_, i) => ({
      pixels: new Uint8ClampedArray([i]),
      delayMs: 60,
    }));
    const out = buildEditedFrameSequence(frames, {
      startFrame: 0,
      endFrame: 49,
      direction: "boomerang",
      speed: 1,
    });
    expect(out).toHaveLength(60);
    expect(out[0]!.delayMs).toBeGreaterThan(60);
  });

  it("computes rotated and square-cropped output dimensions", () => {
    expect(computeOutputDimensions(400, 200, { rotateDeg: 90, cropSquare: false }, 480)).toEqual({
      width: 200,
      height: 400,
    });

    expect(computeOutputDimensions(400, 200, { rotateDeg: 90, cropSquare: true }, 360)).toEqual({
      width: 360,
      height: 360,
    });
  });

  it("distinguishes metadata-only changes from visual GIF edits", () => {
    const base = defaultGifEditOptions(10);
    expect(hasVisualChanges(base, 10)).toBe(false);
    expect(hasVisualChanges({ ...base, filter: "vivid" }, 10)).toBe(true);
    expect(hasVisualChanges({ ...base, text: "Nice!" }, 10)).toBe(true);
    expect(hasVisualChanges({ ...base, sticker: "🔥" }, 10)).toBe(true);
    expect(hasVisualChanges({ ...base, endFrame: 8 }, 10)).toBe(true);
  });
});

describe("updateGif", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.eqCalls = [];
    mockDb.updatePayload = null;
    mockStorage.upload.mockResolvedValue({ error: null });
    mockStorage.remove.mockResolvedValue({ error: null });
  });

  it("updates title and visibility without touching storage when no new blob is passed", async () => {
    const gif = {
      id: "gif-1",
      gif_url: "https://example.supabase.co/storage/v1/object/public/gifs/u1/old.gif",
      title: "Old Title",
      is_public: true,
    };
    mockDb.single.mockResolvedValue({
      data: {
        id: "gif-1",
        user_id: "u1",
        gif_url: gif.gif_url,
        title: "New Title",
        is_public: false,
        source_video_id: null,
        use_count: 2,
        created_at: "2026-12-14T00:00:00Z",
      },
      error: null,
    });

    const updated = await updateGif({
      gif,
      userId: "u1",
      username: "drew",
      title: "  New Title  ",
      isPublic: false,
    });

    expect(mockStorage.upload).not.toHaveBeenCalled();
    expect(mockStorage.remove).not.toHaveBeenCalled();
    expect(mockDb.updatePayload).toEqual({
      gif_url: gif.gif_url,
      title: "New Title",
      is_public: false,
    });
    expect(mockDb.eqCalls).toEqual([
      ["id", "gif-1"],
      ["user_id", "u1"],
    ]);
    expect(updated.username).toBe("drew");
    expect(updated.is_public).toBe(false);
  });

  it("uploads the replacement GIF, updates gif_url, and deletes the old storage object", async () => {
    const gif = {
      id: "gif-2",
      gif_url: "https://example.supabase.co/storage/v1/object/public/gifs/u1/old-clip.gif",
      title: "Clip",
      is_public: true,
    };
    mockDb.single.mockImplementation(async () => ({
      data: {
        id: "gif-2",
        user_id: "u1",
        gif_url: mockDb.updatePayload?.["gif_url"],
        title: "Clip Remix",
        is_public: true,
        source_video_id: null,
        use_count: 1,
        created_at: "2026-12-14T00:00:00Z",
      },
      error: null,
    }));

    const blob = new Blob([new Uint8Array([71, 73, 70])], { type: "image/gif" });
    const updated = await updateGif({
      gif,
      userId: "u1",
      username: "drew",
      title: "Clip Remix",
      blob,
    });

    expect(mockStorage.upload).toHaveBeenCalledTimes(1);
    const uploadedPath = mockStorage.upload.mock.calls[0]![0] as string;
    expect(uploadedPath.startsWith("u1/")).toBe(true);
    expect(updated.gif_url).toContain(uploadedPath);
    expect(mockStorage.remove).toHaveBeenCalledWith(["u1/old-clip.gif"]);
  });

  it("cleans up the newly uploaded object if the database update fails", async () => {
    const gif = {
      id: "gif-3",
      gif_url: "https://example.supabase.co/storage/v1/object/public/gifs/u1/old-3.gif",
      title: "Clip",
      is_public: true,
    };
    mockDb.single.mockResolvedValue({ data: null, error: new Error("RLS denied") });

    const blob = new Blob([new Uint8Array([71, 73, 70])], { type: "image/gif" });
    await expect(
      updateGif({
        gif,
        userId: "u1",
        username: "drew",
        blob,
      }),
    ).rejects.toThrow("RLS denied");

    const uploadedPath = mockStorage.upload.mock.calls[0]![0] as string;
    expect(mockStorage.remove).toHaveBeenCalledWith([uploadedPath]);
  });
});
