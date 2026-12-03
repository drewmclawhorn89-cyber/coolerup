import { sendDirectMessage } from "@/lib/dmMedia";
import type { Story } from "@/lib/stories";

export const MAX_STORY_REPLY_LENGTH = 1800;

export async function sendStoryReply(story: Story, sender: { id: string; handle: string }, reply: string) {
  const text = reply.trim();
  if (!text) return { ok: false, error: "Write a reply first." };
  if (text.length > MAX_STORY_REPLY_LENGTH) return { ok: false, error: "Your reply is too long." };
  if (new Date(story.expires_at).getTime() <= Date.now()) return { ok: false, error: "This story has expired." };
  return sendDirectMessage({
    fromId: sender.id,
    fromUsername: sender.handle,
    toUsername: story.username,
    message: `Replied to your story:\n${text}`,
  });
}