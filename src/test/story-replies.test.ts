import { beforeEach, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dmMedia", () => ({ sendDirectMessage: send }));
import { sendStoryReply } from "@/lib/storyReplies";
import type { Story } from "@/lib/stories";
const story: Story = {
  id: "story-1", username: "creator", media_url: "storage:story.jpg", media_type: "image",
  created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(),
};
beforeEach(() => { send.mockReset(); send.mockResolvedValue({ ok: true }); });
it("delivers the reply to the story creator's inbox", async () => {
  expect(await sendStoryReply(story, { id: "sender-id", handle: "viewer" }, " Love this! ")).toEqual({ ok: true });
  expect(send).toHaveBeenCalledWith({ fromId: "sender-id", fromUsername: "viewer", toUsername: "creator", message: "Replied to your story:\nLove this!" });
});
it("preserves messaging permission failures", async () => {
  send.mockResolvedValue({ ok: false, error: "Messages aren't allowed" });
  expect(await sendStoryReply(story, { id: "sender-id", handle: "viewer" }, "Hello")).toEqual({ ok: false, error: "Messages aren't allowed" });
});
it("doesn't send an empty reply", async () => {
  expect((await sendStoryReply(story, { id: "sender-id", handle: "viewer" }, " ")).ok).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
it("doesn't send replies to expired stories", async () => {
  expect((await sendStoryReply({ ...story, expires_at: "2000-01-01T00:00:00Z" }, { id: "sender-id", handle: "viewer" }, "Hi")).ok).toBe(false);
  expect(send).not.toHaveBeenCalled();
});