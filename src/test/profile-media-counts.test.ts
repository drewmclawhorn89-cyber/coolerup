import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ list: vi.fn(), range: vi.fn(), select: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/fullVideos", () => ({ listFullVideos: mocks.list }));
vi.mock("@/lib/untypedDb", () => ({ untypedDb: { from: () => ({ select: () => ({ eq: () => ({ range: mocks.range }) }) }) } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => {
  const query = { select: mocks.select, eq: mocks.eq, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ count: 27, error: null }).then(resolve) };
  mocks.select.mockReturnValue(query); mocks.eq.mockReturnValue(query); return query;
} } }));
import { countProfileFullVideos, countProfileGifs } from "@/lib/profileMediaCounts";

describe("profile media totals", () => {
  beforeEach(() => vi.clearAllMocks());
  it("counts every full-video page even when visibility filtering shortens one", async () => {
    mocks.list.mockResolvedValueOnce(Array.from({ length: 180 }, () => ({ id: "visible" }))).mockResolvedValueOnce([{ id: "last" }]);
    mocks.range.mockResolvedValueOnce({ data: Array.from({ length: 200 }, () => ({ id: "raw" })), error: null }).mockResolvedValueOnce({ data: [{ id: "last" }], error: null });
    expect(await countProfileFullVideos("creator-id")).toBe(181);
    expect(mocks.list).toHaveBeenLastCalledWith({ authorId: "creator-id", offset: 200, limit: 200 });
  });
  it("counts only the creator's public, non-hidden GIFs and stickers", async () => {
    expect(await countProfileGifs("creator-id")).toBe(27);
    expect(mocks.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(mocks.eq).toHaveBeenCalledWith("user_id", "creator-id");
    expect(mocks.eq).toHaveBeenCalledWith("is_public", true);
    expect(mocks.eq).toHaveBeenCalledWith("hidden", false);
  });
});