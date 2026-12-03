import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ eq: vi.fn(), range: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => {
    const query = { select: () => query, eq: mocks.eq, order: () => query, range: mocks.range };
    mocks.eq.mockReturnValue(query);
    return query;
  } },
}));

import { listPublicGifPage } from "@/lib/gifPages";

it("shows only public GIFs and stickers from the profile's account", async () => {
  mocks.range.mockResolvedValue({ data: [], error: null });
  await listPublicGifPage("", 12, 12, "profile-owner");
  expect(mocks.eq).toHaveBeenCalledWith("user_id", "profile-owner");
  expect(mocks.eq).toHaveBeenCalledWith("is_public", true);
  expect(mocks.eq).toHaveBeenCalledWith("hidden", false);
  expect(mocks.range).toHaveBeenCalledWith(12, 23);
});