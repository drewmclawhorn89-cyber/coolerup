// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultEditOptions } from "@/lib/videoEdit";
import {
  BUILTIN_VIDEO_TEMPLATES,
  VIDEO_TEMPLATES_KEY,
  applyTemplateToEditOptions,
  createTemplateFromEditOptions,
  deleteCustomTemplate,
  extractVideoTemplatesFromLinks,
  saveCustomTemplate,
  totalTemplateDuration,
  validateVideoTemplate,
} from "@/lib/videoTemplates";
import { TikTokVideoEditor } from "@/components/TikTokVideoEditor";
import { TikTokTemplateStudio } from "@/components/TikTokTemplateStudio";

const refreshProfileMock = vi.fn();

const mockState = vi.hoisted(() => ({
  savedLinksPayload: null as Record<string, unknown> | null,
  currentLinks: {
    website: "https://example.com",
    _customization: { accent_color: "#fe2c55" },
    _fb_page: { pageCategory: "Video Creator" },
  } as Record<string, unknown>,
  ffmpegExecArgs: [] as string[][],
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  refreshProfile: () => refreshProfileMock(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { links: mockState.currentLinks },
            error: null,
          }),
        }),
      }),
      update: (payload: { links: Record<string, unknown> }) => {
        mockState.savedLinksPayload = payload.links;
        mockState.currentLinks = payload.links;
        return {
          eq: async () => ({ error: null }),
        };
      },
    }),
  },
}));

vi.mock("@/lib/videoCompression", () => ({
  loadFfmpeg: async () => ({
    writeFile: vi.fn(async () => {}),
    exec: vi.fn(async (args: string[]) => {
      mockState.ffmpegExecArgs.push(args);
      return 0;
    }),
    readFile: vi.fn(async () => new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])),
    deleteFile: vi.fn(async () => {}),
    on: vi.fn(),
    off: vi.fn(),
  }),
}));

describe("TikTok video templates engine & persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
    refreshProfileMock.mockClear();
    mockState.savedLinksPayload = null;
    mockState.ffmpegExecArgs = [];
    mockState.currentLinks = {
      website: "https://example.com",
      _customization: { accent_color: "#fe2c55" },
      _fb_page: { pageCategory: "Video Creator" },
    };
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => "blob:mock-preview"),
      });
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("applies built-in templates onto video edit options with fresh overlay IDs", () => {
    const beatTpl = BUILTIN_VIDEO_TEMPLATES[0]!;
    expect(beatTpl).toBeDefined();
    expect(totalTemplateDuration(beatTpl)).toBe(7);

    const applied = applyTemplateToEditOptions(beatTpl, 12);
    expect(applied.filterId).toBe("pop");
    expect(applied.speed).toBe(1);
    expect(applied.endSeconds).toBe(7);
    expect(applied.textOverlays).toHaveLength(1);
    expect(applied.textOverlays[0]?.text).toBe("WAIT FOR THE DROP");
    expect(applied.textOverlays[0]?.id).not.toBe(beatTpl.textOverlays[0]?.id);
    expect(applied.stickerOverlays[0]?.emoji).toBe("⚡");
  });

  it("creates custom templates from edit options and rejects unsafe overlay text", () => {
    const base = createDefaultEditOptions(10);
    const created = createTemplateFromEditOptions({
      name: "Sunday Vibes",
      category: "aesthetic",
      soundTitle: "Warm Sunset",
      options: {
        ...base,
        filterId: "warm",
        speed: 1.5,
        textOverlays: [
          {
            id: "t1",
            text: "Good morning!",
            xPercent: 50,
            yPercent: 30,
            color: "#FFFFFF",
            style: "box",
            fontScale: 1,
          },
        ],
      },
      authorHandle: "drew",
    });

    expect(created.name).toBe("Sunday Vibes");
    expect(created.filterId).toBe("warm");
    expect(created.speed).toBe(1.5);
    expect(validateVideoTemplate(created).valid).toBe(true);

    const bad = validateVideoTemplate({
      ...created,
      name: "<script>alert(1)</script>",
    });
    expect(bad.valid).toBe(false);
  });

  it("persists and deletes custom templates in Supabase while preserving sibling profile keys", async () => {
    const draft = createTemplateFromEditOptions({
      name: "My Beat Cut",
      category: "beat_sync",
      options: { ...createDefaultEditOptions(6), filterId: "vivid", speed: 2 },
    });

    const saveRes = await saveCustomTemplate("user-1", draft, mockState.currentLinks);
    expect(saveRes.ok).toBe(true);
    expect(mockState.savedLinksPayload).not.toBeNull();
    expect(mockState.savedLinksPayload?.["website"]).toBe("https://example.com");
    expect(mockState.savedLinksPayload?.["_customization"]).toEqual({ accent_color: "#fe2c55" });
    expect(mockState.savedLinksPayload?.["_fb_page"]).toEqual({ pageCategory: "Video Creator" });

    const extracted = extractVideoTemplatesFromLinks(mockState.savedLinksPayload);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.name).toBe("My Beat Cut");

    const delRes = await deleteCustomTemplate(
      "user-1",
      extracted[0]!.id,
      mockState.savedLinksPayload,
    );
    expect(delRes.ok).toBe(true);
    expect(delRes.items).toHaveLength(0);
    expect(mockState.savedLinksPayload?.[VIDEO_TEMPLATES_KEY]).toEqual([]);
    expect(mockState.savedLinksPayload?.["_fb_page"]).toEqual({ pageCategory: "Video Creator" });
  });

  it("lets users apply templates and save their current edit as a template in TikTokVideoEditor", async () => {
    let latest = createDefaultEditOptions(15);
    const onChange = vi.fn((next) => {
      latest = next;
    });

    const { rerender } = render(
      <TikTokVideoEditor
        previewSrc=""
        options={latest}
        onChange={onChange}
        userId="user-1"
        authorHandle="drew"
        profileLinks={mockState.currentLinks}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Templates" }));
    expect(screen.getByText("Beat Sync Drops")).toBeInTheDocument();

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    fireEvent.click(applyButtons[0]!);
    expect(latest.filterId).toBe("pop");
    expect(latest.textOverlays[0]?.text).toBe("WAIT FOR THE DROP");

    rerender(
      <TikTokVideoEditor
        previewSrc=""
        options={latest}
        onChange={onChange}
        userId="user-1"
        authorHandle="drew"
        profileLinks={mockState.currentLinks}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Save as template" })[0]!);
    fireEvent.change(screen.getByPlaceholderText("Template name (e.g. Weekend Glow)…"), {
      target: { value: "Creator Hype Preset" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await waitFor(() => {
      expect(screen.getByText("Creator Hype Preset")).toBeInTheDocument();
    });
  });

  it("supports Create Template and Use Template multi-clip export in TikTokTemplateStudio", async () => {
    const onExported = vi.fn();
    const onClose = vi.fn();

    const { container } = render(
      <TikTokTemplateStudio
        open={true}
        onClose={onClose}
        onExported={onExported}
        userId="user-1"
        authorHandle="drew"
        profileLinks={mockState.currentLinks}
      />,
    );

    // Browse -> Create template
    fireEvent.click(screen.getByRole("button", { name: /Create template/i }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Weekend Beat Cut"), {
      target: { value: "Summer Recap 2x" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add clip/i }));
    fireEvent.change(screen.getByPlaceholderText("Add template text overlay (e.g. POV: Day 1)…"), {
      target: { value: "Summer 2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await waitFor(() => {
      expect(screen.getByText("Summer Recap 2x")).toBeInTheDocument();
    });

    // Use the newly created template
    const useButtons = screen.getAllByRole("button", { name: "Use template" });
    fireEvent.click(useButtons[0]!);

    const fileInput = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const f1 = new File([new Uint8Array([1, 2, 3])], "photo1.jpg", { type: "image/jpeg" });
    const f2 = new File([new Uint8Array([4, 5, 6])], "photo2.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [f1, f2] } });

    fireEvent.click(screen.getByRole("button", { name: /Export & post/i }));

    await waitFor(() => {
      expect(onExported).toHaveBeenCalledTimes(1);
    });
    const exportedFile = onExported.mock.calls[0]?.[0] as File;
    expect(exportedFile).toBeInstanceOf(File);
    expect(exportedFile.type).toBe("video/mp4");
    expect(mockState.ffmpegExecArgs.length).toBeGreaterThan(0);
  });

  it("wires Templates into LiveStreamDialog, UploadDialog, index.tsx, and EditProfileDialog preservation", () => {
    const root = resolve(__dirname, "../..");
    const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

    expect(read("src/components/LiveStreamDialog.tsx")).toContain("onTemplates");
    expect(read("src/components/UploadDialog.tsx")).toContain("TikTokTemplateStudio");
    expect(read("src/routes/index.tsx")).toContain("TikTokTemplateStudio");
    expect(read("src/routes/index.tsx")).toContain("onTemplates=");
    expect(read("src/components/EditProfileDialog.tsx")).toContain("VIDEO_TEMPLATES_KEY");
  });
});
