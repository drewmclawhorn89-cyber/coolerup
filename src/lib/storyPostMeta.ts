export type StoryBackdropStyle = "blur" | "gradient" | "black";

export type SharedPostStoryMeta = {
  postId: string;
  kind: "short" | "full";
  author: string;
  caption?: string | null;
  note?: string | null;
  bg?: StoryBackdropStyle;
};

const STORY_META_HASH = "#cu_post=";

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(encoded: string): string {
  const padded =
    encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function sanitizeStoryText(raw: string | null | undefined, maxLen = 120): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function encodeStoryPostMeta(
  rawMediaUrl: string,
  meta?: SharedPostStoryMeta | null,
): string {
  const { rawMediaUrl: cleanUrl } = parseStoryPostMeta(rawMediaUrl);
  if (!meta || !meta.postId || !meta.author) return cleanUrl;

  const payload: SharedPostStoryMeta = {
    postId: meta.postId,
    kind: meta.kind === "full" ? "full" : "short",
    author: meta.author.replace(/^@+/, "").trim(),
    ...(meta.caption ? { caption: sanitizeStoryText(meta.caption, 120) } : {}),
    ...(meta.note ? { note: sanitizeStoryText(meta.note, 120) } : {}),
    ...(meta.bg && (meta.bg === "blur" || meta.bg === "gradient" || meta.bg === "black")
      ? { bg: meta.bg }
      : {}),
  };

  return `${cleanUrl}${STORY_META_HASH}${encodeBase64Url(JSON.stringify(payload))}`;
}

export function parseStoryPostMeta(mediaUrl: string): {
  rawMediaUrl: string;
  postMeta: SharedPostStoryMeta | null;
} {
  if (typeof mediaUrl !== "string") return { rawMediaUrl: "", postMeta: null };
  const idx = mediaUrl.indexOf(STORY_META_HASH);
  if (idx === -1) return { rawMediaUrl: mediaUrl, postMeta: null };

  const rawMediaUrl = mediaUrl.slice(0, idx);
  const encoded = mediaUrl.slice(idx + STORY_META_HASH.length).trim();
  if (!encoded) return { rawMediaUrl, postMeta: null };

  try {
    const parsed = JSON.parse(decodeBase64Url(encoded)) as Partial<SharedPostStoryMeta> | null;
    if (
      !parsed ||
      typeof parsed.postId !== "string" ||
      !parsed.postId ||
      typeof parsed.author !== "string" ||
      !parsed.author
    ) {
      return { rawMediaUrl, postMeta: null };
    }
    const bg: StoryBackdropStyle =
      parsed.bg === "gradient" || parsed.bg === "black" ? parsed.bg : "blur";
    return {
      rawMediaUrl,
      postMeta: {
        postId: parsed.postId,
        kind: parsed.kind === "full" ? "full" : "short",
        author: parsed.author,
        caption: typeof parsed.caption === "string" ? parsed.caption : null,
        note: typeof parsed.note === "string" ? parsed.note : null,
        bg,
      },
    };
  } catch {
    return { rawMediaUrl, postMeta: null };
  }
}

export function storyOriginalPostHref(meta: SharedPostStoryMeta): string {
  if (meta.kind === "full") {
    return `/watch/${encodeURIComponent(meta.postId)}`;
  }
  return `/u/${encodeURIComponent(meta.author)}?video=${encodeURIComponent(meta.postId)}`;
}
