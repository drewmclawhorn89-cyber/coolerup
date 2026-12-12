export type StoryBackdropStyle = "blur" | "gradient" | "black";
export type StoryFilterStyle = "none" | "warm" | "cool" | "bw" | "vivid";
export type StoryTextStyle = "classic" | "boxed" | "neon";
export type StoryTextPosition = "top" | "center" | "bottom";
export type StoryTextColor = "white" | "black" | "pink" | "cyan" | "yellow";

export type SharedPostStoryMeta = {
  postId: string;
  kind: "short" | "full";
  author: string;
  caption?: string | null;
  note?: string | null;
  bg?: StoryBackdropStyle;
};

export type StoryStyleMeta = {
  text?: string | null;
  textStyle?: StoryTextStyle;
  textPos?: StoryTextPosition;
  textColor?: StoryTextColor;
  filter?: StoryFilterStyle;
  bg?: StoryBackdropStyle;
  muted?: boolean;
};

const STORY_META_HASH = "#cu_post=";
const STORY_STYLE_HASH = "#cu_story=";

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

export function storyFilterCss(filter: StoryFilterStyle | null | undefined): string | undefined {
  switch (filter) {
    case "warm":
      return "sepia(0.22) saturate(1.28) brightness(1.04)";
    case "cool":
      return "saturate(0.95) hue-rotate(12deg) contrast(1.06)";
    case "bw":
      return "grayscale(1) contrast(1.12)";
    case "vivid":
      return "saturate(1.42) contrast(1.08)";
    default:
      return undefined;
  }
}

function stripStoryHashes(mediaUrl: string): string {
  if (typeof mediaUrl !== "string") return "";
  const postIdx = mediaUrl.indexOf(STORY_META_HASH);
  const styleIdx = mediaUrl.indexOf(STORY_STYLE_HASH);
  const cut = postIdx === -1 ? styleIdx : styleIdx === -1 ? postIdx : Math.min(postIdx, styleIdx);
  return cut === -1 ? mediaUrl : mediaUrl.slice(0, cut);
}

export function encodeStoryPostMeta(
  rawMediaUrl: string,
  meta?: SharedPostStoryMeta | null,
): string {
  const cleanUrl = stripStoryHashes(rawMediaUrl);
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

export function encodeStoryStyleMeta(rawMediaUrl: string, style?: StoryStyleMeta | null): string {
  const cleanUrl = stripStoryHashes(rawMediaUrl);
  if (!style) return cleanUrl;

  const text = sanitizeStoryText(style.text, 120);
  const textStyle: StoryTextStyle =
    style.textStyle === "boxed" || style.textStyle === "neon" ? style.textStyle : "classic";
  const textPos: StoryTextPosition =
    style.textPos === "top" || style.textPos === "bottom" ? style.textPos : "center";
  const textColor: StoryTextColor =
    style.textColor === "black" ||
    style.textColor === "pink" ||
    style.textColor === "cyan" ||
    style.textColor === "yellow"
      ? style.textColor
      : "white";
  const filter: StoryFilterStyle =
    style.filter === "warm" ||
    style.filter === "cool" ||
    style.filter === "bw" ||
    style.filter === "vivid"
      ? style.filter
      : "none";
  const bg: StoryBackdropStyle =
    style.bg === "gradient" || style.bg === "black" ? style.bg : "blur";
  const muted = style.muted === true;

  if (!text && filter === "none" && bg === "blur" && !muted) {
    return cleanUrl;
  }

  const payload: StoryStyleMeta = {
    ...(text ? { text, textStyle, textPos, textColor } : {}),
    ...(filter !== "none" ? { filter } : {}),
    ...(bg !== "blur" ? { bg } : {}),
    ...(muted ? { muted: true } : {}),
  };

  return `${cleanUrl}${STORY_STYLE_HASH}${encodeBase64Url(JSON.stringify(payload))}`;
}

export function parseStoryPostMeta(mediaUrl: string): {
  rawMediaUrl: string;
  postMeta: SharedPostStoryMeta | null;
} {
  if (typeof mediaUrl !== "string") return { rawMediaUrl: "", postMeta: null };
  const rawMediaUrl = stripStoryHashes(mediaUrl);
  const idx = mediaUrl.indexOf(STORY_META_HASH);
  if (idx === -1) return { rawMediaUrl, postMeta: null };

  const after = mediaUrl.slice(idx + STORY_META_HASH.length);
  const nextHash = after.indexOf("#");
  const encoded = (nextHash === -1 ? after : after.slice(0, nextHash)).trim();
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

export function parseStoryStyleMeta(mediaUrl: string): StoryStyleMeta | null {
  if (typeof mediaUrl !== "string") return null;
  const idx = mediaUrl.indexOf(STORY_STYLE_HASH);
  if (idx === -1) return null;

  const after = mediaUrl.slice(idx + STORY_STYLE_HASH.length);
  const nextHash = after.indexOf("#");
  const encoded = (nextHash === -1 ? after : after.slice(0, nextHash)).trim();
  if (!encoded) return null;

  try {
    const parsed = JSON.parse(decodeBase64Url(encoded)) as Partial<StoryStyleMeta> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const text = typeof parsed.text === "string" ? sanitizeStoryText(parsed.text, 120) : null;
    const textStyle: StoryTextStyle =
      parsed.textStyle === "boxed" || parsed.textStyle === "neon" ? parsed.textStyle : "classic";
    const textPos: StoryTextPosition =
      parsed.textPos === "top" || parsed.textPos === "bottom" ? parsed.textPos : "center";
    const textColor: StoryTextColor =
      parsed.textColor === "black" ||
      parsed.textColor === "pink" ||
      parsed.textColor === "cyan" ||
      parsed.textColor === "yellow"
        ? parsed.textColor
        : "white";
    const filter: StoryFilterStyle =
      parsed.filter === "warm" ||
      parsed.filter === "cool" ||
      parsed.filter === "bw" ||
      parsed.filter === "vivid"
        ? parsed.filter
        : "none";
    const bg: StoryBackdropStyle =
      parsed.bg === "gradient" || parsed.bg === "black" ? parsed.bg : "blur";

    return {
      text: text || null,
      textStyle,
      textPos,
      textColor,
      filter,
      bg,
      muted: parsed.muted === true,
    };
  } catch {
    return null;
  }
}

export function storyOriginalPostHref(meta: SharedPostStoryMeta): string {
  if (meta.kind === "full") {
    return `/watch/${encodeURIComponent(meta.postId)}`;
  }
  return `/u/${encodeURIComponent(meta.author)}?video=${encodeURIComponent(meta.postId)}`;
}

export function stickerClasses(style?: StoryStyleMeta | null): string {
  const color = style?.textColor ?? "white";
  const textStyle = style?.textStyle ?? "classic";
  const colorClass =
    color === "black"
      ? "text-zinc-950"
      : color === "pink"
        ? "text-[#fe2c55]"
        : color === "cyan"
          ? "text-cyan-300"
          : color === "yellow"
            ? "text-amber-300"
            : "text-white";

  if (textStyle === "boxed") {
    const bgClass =
      color === "black"
        ? "bg-white/95 text-zinc-950"
        : color === "pink"
          ? "bg-[#fe2c55]/95 text-white"
          : color === "cyan"
            ? "bg-cyan-400/95 text-zinc-950"
            : color === "yellow"
              ? "bg-amber-300/95 text-zinc-950"
              : "bg-black/75 text-white";
    return `rounded-xl px-3.5 py-2 font-bold shadow-lg backdrop-blur-sm ${bgClass}`;
  }

  if (textStyle === "neon") {
    return `font-extrabold tracking-tight ${colorClass} [text-shadow:0_0_12px_currentColor,0_2px_8px_rgba(0,0,0,0.9)]`;
  }

  return `font-bold ${colorClass} [text-shadow:0_2px_10px_rgba(0,0,0,0.9)]`;
}

export function stickerPositionClass(pos?: StoryTextPosition): string {
  if (pos === "top") return "top-20";
  if (pos === "bottom") return "bottom-28";
  return "top-1/2 -translate-y-1/2";
}
