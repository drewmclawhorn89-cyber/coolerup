import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  insert: vi.fn(),
  single: vi.fn(),
  storage: vi.fn(),
  table: vi.fn(),
}));
vi.mock("@/lib/creatorMembership", () => ({ membershipEnvironment: () => "sandbox" }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: { from: mocks.storage },
    from: mocks.table,
  },
}));
import { publishMemberPost } from "@/lib/memberPosts";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.storage.mockReturnValue({ upload: mocks.upload, remove: mocks.remove });
  mocks.table.mockReturnValue({ insert: mocks.insert });
  mocks.insert.mockReturnValue({ select: () => ({ single: mocks.single }) });
  mocks.upload.mockResolvedValue({ error: null });
  mocks.remove.mockResolvedValue({ error: null });
  mocks.single.mockResolvedValue({ data: { id: "post-id" }, error: null });
});
it("publishes only to private, account-owned environment paths", async () => {
  const file = new File(["photo"], "post.png", { type: "image/png" });
  await publishMemberPost("creator-id", "Members only", file);
  expect(mocks.storage).toHaveBeenCalledWith("members-only");
  expect(mocks.upload).toHaveBeenCalledWith(expect.stringMatching(/^creator-id\/sandbox\//), file, {
    contentType: "image/png",
    upsert: false,
  });
  expect(mocks.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      creator_id: "creator-id",
      environment: "sandbox",
      caption: "Members only",
      media_type: "image",
    }),
  );
});
it("removes the private upload if publishing is rejected", async () => {
  mocks.single.mockResolvedValue({ data: null, error: new Error("Blocked by safety") });
  await expect(
    publishMemberPost(
      "creator-id",
      "Rejected",
      new File(["photo"], "post.png", { type: "image/png" }),
    ),
  ).rejects.toThrow("Blocked by safety");
  expect(mocks.remove).toHaveBeenCalledWith([expect.stringMatching(/^creator-id\/sandbox\//)]);
});
it("rejects unsupported files before uploading", async () => {
  await expect(
    publishMemberPost(
      "creator-id",
      "Caption",
      new File(["code"], "post.html", { type: "text/html" }),
    ),
  ).rejects.toThrow("supported photo or video");
  expect(mocks.upload).not.toHaveBeenCalled();
});
