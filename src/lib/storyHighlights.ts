import { supabase } from "@/integrations/supabase/client";
import { safeRandomUUID } from "@/lib/browserSafe";
import { untypedDb } from "@/lib/untypedDb";
import { resolveStoryUrl, type Story } from "@/lib/stories";
import { sanitizeStoryText } from "@/lib/storyPostMeta";

export const HIGHLIGHTS_CHANGED_EVENT = "coolerup:highlights-changed";
export const MAX_HIGHLIGHT_TITLE_LENGTH = 40;

export type StoryHighlightItem = {
  id: string;
  highlight_id: string;
  user_id: string;
  story_id: string | null;
  media_url: string;
  media_type: "image" | "video";
  story_created_at: string;
  position: number;
  created_at: string;
};

export type StoryHighlight = {
  id: string;
  user_id: string;
  username: string;
  title: string;
  cover_url: string | null;
  created_at: string;
  updated_at: string;
  items: StoryHighlightItem[];
};

const db = untypedDb;
const STORY_PREFIX = "storage:";

export function notifyHighlightsChanged(username?: string | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(HIGHLIGHTS_CHANGED_EVENT, { detail: { username } }));
}

export function sanitizeHighlightTitle(raw: string | null | undefined): string {
  return sanitizeStoryText(raw, MAX_HIGHLIGHT_TITLE_LENGTH);
}

function isMissingSchemaError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "PGRST205" ||
    code === "42883" ||
    code === "42P01" ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the function") ||
    (msg.includes("relation") && msg.includes("does not exist"))
  );
}

function mapWriteError(error: { code?: string; message?: string } | null | undefined): Error {
  if (isMissingSchemaError(error)) {
    return new Error("Story highlights are temporarily unavailable. Please try again shortly.");
  }
  const msg = error?.message ?? "";
  if (/row-level security/i.test(msg)) {
    return new Error("Complete ID verification to manage highlights");
  }
  return new Error(msg || "Couldn't save highlight");
}

async function uploadHighlightFile(
  userId: string,
  file: File,
): Promise<{ media_url: string; media_type: "image" | "video" }> {
  const isVideo = file.type.startsWith("video/");
  const isSafeImage = file.type.startsWith("image/") && file.type !== "image/svg+xml";
  if (!isVideo && !isSafeImage) {
    throw new Error("Only photos and videos can be added to highlights");
  }
  const media_type = isVideo ? "video" : "image";
  const rawExt =
    file.name
      .split(".")
      .pop()
      ?.replace(/[^a-z0-9]/gi, "")
      .slice(0, 8) ?? "";
  const ext = rawExt || (media_type === "video" ? "mp4" : "jpg");
  const path = `${userId}/stories/${safeRandomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("videos").upload(path, file, {
    contentType: file.type,
  });
  if (error) throw error;
  return { media_url: STORY_PREFIX + path, media_type };
}

export async function fetchProfileHighlights(username: string): Promise<StoryHighlight[]> {
  const cleanHandle = username.replace(/^@+/, "").trim();
  if (!cleanHandle) return [];

  const { data: highlights, error } = await db
    .from("story_highlights")
    .select("*")
    .ilike("username", cleanHandle)
    .order("updated_at", { ascending: false });

  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }

  const rows = (highlights ?? []) as Array<Omit<StoryHighlight, "items">>;
  if (rows.length === 0) return [];

  const ids = rows.map((h) => h.id);
  const { data: itemRows, error: itemsErr } = await db
    .from("story_highlight_items")
    .select("*")
    .in("highlight_id", ids)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  if (itemsErr && !isMissingSchemaError(itemsErr)) {
    throw itemsErr;
  }

  const itemsByHighlight = new Map<string, StoryHighlightItem[]>();
  for (const item of (itemRows ?? []) as StoryHighlightItem[]) {
    const list = itemsByHighlight.get(item.highlight_id) ?? [];
    list.push(item);
    itemsByHighlight.set(item.highlight_id, list);
  }

  return rows
    .map((hl) => ({
      ...hl,
      items: itemsByHighlight.get(hl.id) ?? [],
    }))
    .filter((hl) => hl.items.length > 0);
}

/** Fetches the signed-in user's own highlight ids containing a given story id. */
export async function fetchStoryHighlightIds(storyId: string): Promise<string[]> {
  if (!storyId) return [];
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await db
    .from("story_highlight_items")
    .select("highlight_id")
    .eq("user_id", user.id)
    .eq("story_id", storyId);

  if (error) {
    if (isMissingSchemaError(error)) return [];
    return [];
  }
  return Array.from(
    new Set(
      ((data ?? []) as Array<{ highlight_id?: string | null }>)
        .map((r) => r.highlight_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  );
}

/** Fetches all highlights owned by the signed-in user (even if empty while editing). */
export async function fetchOwnHighlights(): Promise<StoryHighlight[]> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: highlights, error } = await db
    .from("story_highlights")
    .select("*")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }

  const rows = (highlights ?? []) as Array<Omit<StoryHighlight, "items">>;
  if (rows.length === 0) return [];

  const { data: itemRows } = await db
    .from("story_highlight_items")
    .select("*")
    .in(
      "highlight_id",
      rows.map((r) => r.id),
    )
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });

  const itemsByHighlight = new Map<string, StoryHighlightItem[]>();
  for (const item of (itemRows ?? []) as StoryHighlightItem[]) {
    const list = itemsByHighlight.get(item.highlight_id) ?? [];
    list.push(item);
    itemsByHighlight.set(item.highlight_id, list);
  }

  return rows.map((hl) => ({
    ...hl,
    items: itemsByHighlight.get(hl.id) ?? [],
  }));
}

/** Fetches active and archived stories owned by the signed-in user for the Highlight picker. */
export async function fetchHighlightPickerStories(username: string): Promise<Story[]> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await db
    .from("stories")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(60);

  if (!error && Array.isArray(data)) return data as Story[];

  // Fallback by username if needed
  const cleanHandle = username.replace(/^@+/, "").trim();
  if (!cleanHandle) return [];
  const byUser = await db
    .from("stories")
    .select("*")
    .eq("username", cleanHandle)
    .order("created_at", { ascending: false })
    .limit(60);
  return (byUser.data ?? []) as Story[];
}

export async function createHighlight({
  username,
  title,
  stories = [],
  files = [],
}: {
  username: string;
  title: string;
  stories?: Story[];
  files?: File[];
}): Promise<StoryHighlight> {
  const cleanTitle = sanitizeHighlightTitle(title);
  if (!cleanTitle) throw new Error("Enter a highlight title");
  if (stories.length === 0 && files.length === 0) {
    throw new Error("Pick at least one story, photo, or video");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to create a highlight");

  const uploaded = await Promise.all(files.map((file) => uploadHighlightFile(user.id, file)));
  const itemsToInsert: Array<{
    story_id: string | null;
    media_url: string;
    media_type: "image" | "video";
    story_created_at: string;
  }> = [
    ...stories.map((s) => ({
      story_id: s.id,
      media_url: s.media_url,
      media_type: s.media_type,
      story_created_at: s.created_at,
    })),
    ...uploaded.map((u) => ({
      story_id: null,
      media_url: u.media_url,
      media_type: u.media_type,
      story_created_at: new Date().toISOString(),
    })),
  ];

  const cleanHandle = username.replace(/^@+/, "").trim();
  const coverUrl = itemsToInsert[0]?.media_url ?? null;

  const { data: created, error: hlErr } = await db
    .from("story_highlights")
    .insert({
      user_id: user.id,
      username: cleanHandle,
      title: cleanTitle,
      cover_url: coverUrl,
    })
    .select("*")
    .single();

  if (hlErr || !created) {
    throw mapWriteError(hlErr);
  }

  const highlight = created as Omit<StoryHighlight, "items">;
  const payload = itemsToInsert.map((item, idx) => ({
    highlight_id: highlight.id,
    user_id: user.id,
    story_id: item.story_id,
    media_url: item.media_url,
    media_type: item.media_type,
    story_created_at: item.story_created_at,
    position: idx,
  }));

  const { data: insertedItems, error: itemsErr } = await db
    .from("story_highlight_items")
    .insert(payload)
    .select("*");

  if (itemsErr) {
    await db.from("story_highlights").delete().eq("id", highlight.id);
    throw mapWriteError(itemsErr);
  }

  notifyHighlightsChanged(cleanHandle);
  return {
    ...highlight,
    items: (insertedItems ?? []) as StoryHighlightItem[],
  };
}

export async function addItemsToHighlight(
  highlightId: string,
  { stories = [], files = [] }: { stories?: Story[]; files?: File[] },
): Promise<StoryHighlightItem[]> {
  if (!highlightId) throw new Error("Highlight not found");
  if (stories.length === 0 && files.length === 0) return [];

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to update highlights");

  const { data: existing } = await db
    .from("story_highlight_items")
    .select("story_id, position")
    .eq("highlight_id", highlightId)
    .order("position", { ascending: false });

  const existingRows = (existing ?? []) as Array<{ story_id: string | null; position: number }>;
  const existingStoryIds = new Set(existingRows.map((r) => r.story_id).filter(Boolean) as string[]);
  let nextPos = (existingRows[0]?.position ?? -1) + 1;

  const newStories = stories.filter((s) => !existingStoryIds.has(s.id));
  const uploaded = await Promise.all(files.map((file) => uploadHighlightFile(user.id, file)));

  const rows = [
    ...newStories.map((s) => ({
      highlight_id: highlightId,
      user_id: user.id,
      story_id: s.id,
      media_url: s.media_url,
      media_type: s.media_type,
      story_created_at: s.created_at,
      position: nextPos++,
    })),
    ...uploaded.map((u) => ({
      highlight_id: highlightId,
      user_id: user.id,
      story_id: null,
      media_url: u.media_url,
      media_type: u.media_type,
      story_created_at: new Date().toISOString(),
      position: nextPos++,
    })),
  ];

  if (rows.length === 0) return [];

  const { data: inserted, error } = await db.from("story_highlight_items").insert(rows).select("*");
  if (error) throw mapWriteError(error);

  notifyHighlightsChanged();
  return (inserted ?? []) as StoryHighlightItem[];
}

/** Toggles whether a story belongs to a Highlight; returns the new membership state. */
export async function toggleStoryInHighlight(highlightId: string, story: Story): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to save highlights");

  const { data: existing, error: selErr } = await db
    .from("story_highlight_items")
    .select("id")
    .eq("highlight_id", highlightId)
    .eq("story_id", story.id)
    .maybeSingle();

  if (selErr && !isMissingSchemaError(selErr)) {
    throw mapWriteError(selErr);
  }

  if (existing && (existing as { id?: string }).id) {
    const { error: delErr } = await db
      .from("story_highlight_items")
      .delete()
      .eq("id", (existing as { id: string }).id);
    if (delErr) throw mapWriteError(delErr);
    notifyHighlightsChanged(story.username);
    return false;
  }

  await addItemsToHighlight(highlightId, { stories: [story] });
  notifyHighlightsChanged(story.username);
  return true;
}

export async function removeHighlightItem(highlightId: string, itemId: string): Promise<void> {
  const { error } = await db
    .from("story_highlight_items")
    .delete()
    .eq("id", itemId)
    .eq("highlight_id", highlightId);
  if (error) throw mapWriteError(error);
  notifyHighlightsChanged();
}

export async function renameHighlight(highlightId: string, title: string): Promise<string> {
  const cleanTitle = sanitizeHighlightTitle(title);
  if (!cleanTitle) throw new Error("Enter a highlight title");

  const { error } = await db
    .from("story_highlights")
    .update({ title: cleanTitle, updated_at: new Date().toISOString() })
    .eq("id", highlightId);
  if (error) throw mapWriteError(error);
  notifyHighlightsChanged();
  return cleanTitle;
}

export async function deleteHighlight(highlightId: string): Promise<void> {
  const { error } = await db.from("story_highlights").delete().eq("id", highlightId);
  if (error) throw mapWriteError(error);
  notifyHighlightsChanged();
}

export function resolveHighlightCoverUrl(highlight: StoryHighlight): Promise<string> {
  const raw = highlight.cover_url || highlight.items[0]?.media_url || "";
  if (!raw) return Promise.resolve("");
  return resolveStoryUrl(raw);
}

/** Converts Highlight items into StoryViewer-compatible slides while retaining item IDs. */
export function highlightToStories(highlight: StoryHighlight): Story[] {
  return highlight.items.map((item) => ({
    id: item.id,
    username: highlight.username,
    media_url: item.media_url,
    media_type: item.media_type,
    created_at: item.story_created_at || item.created_at,
    expires_at: "2099-01-01T00:00:00.000Z",
    likes_count: 0,
    views_count: 0,
  }));
}
