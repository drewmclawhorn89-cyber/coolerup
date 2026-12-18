import { refreshProfile } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { checkCustomizationTextSafety } from "@/lib/profileCustomization";

export const FACEBOOK_PAGE_ADDONS_KEY = "_fb_page";
export const FACEBOOK_PAGE_ADDONS_CHANGED_EVENT = "coolerup-fb-page-addons-changed";

export type FacebookSectionKey =
  "page_category" | "intro" | "featured" | "hobbies" | "life_events" | "favorites" | "page_action";

export type LifeEventCategory = "work" | "education" | "relationship" | "home" | "milestone";

export type RelationshipStatus =
  "" | "Single" | "In a relationship" | "Engaged" | "Married" | "It's complicated";

export type FacebookIntroDetails = {
  work: string;
  education: string;
  livesIn: string;
  hometown: string;
  relationshipStatus: RelationshipStatus;
  nickname: string;
};

export type FacebookFeaturedCard = {
  title: string;
  note: string;
  linkLabel: string;
  linkUrl: string;
};

export type FacebookLifeEvent = {
  id: string;
  title: string;
  category: LifeEventCategory;
  year: string;
  description: string;
};

export type FacebookFavorites = {
  music: string;
  movies: string;
  games: string;
  sports: string;
};

export type FacebookPageAction = {
  hours: string;
  location: string;
  contactEmail: string;
  ctaLabel: string;
  ctaUrl: string;
};

export type FacebookPageAddons = {
  enabledSections: Record<FacebookSectionKey, boolean>;
  pageCategory: string;
  intro: FacebookIntroDetails;
  hobbies: string[];
  featured: FacebookFeaturedCard;
  lifeEvents: FacebookLifeEvent[];
  favorites: FacebookFavorites;
  pageAction: FacebookPageAction;
  updated_at?: string | undefined;
};

export const PAGE_CATEGORY_PRESETS = [
  "Digital Creator",
  "Video Creator",
  "Musician / Band",
  "Gamer",
  "Artist",
  "Photographer",
  "Public Figure",
  "Local Business",
  "Entrepreneur",
  "Blogger",
] as const;

export const HOBBY_PRESETS = [
  "Music",
  "Gaming",
  "Photography",
  "Cooking",
  "Fitness",
  "Travel",
  "Art",
  "Movies",
  "Sports",
  "Fashion",
  "Reading",
  "Pets",
] as const;

export const RELATIONSHIP_STATUS_OPTIONS: ReadonlyArray<{
  value: RelationshipStatus;
  label: string;
}> = [
  { value: "", label: "Not shown" },
  { value: "Single", label: "Single" },
  { value: "In a relationship", label: "In a relationship" },
  { value: "Engaged", label: "Engaged" },
  { value: "Married", label: "Married" },
  { value: "It's complicated", label: "It's complicated" },
];

export const LIFE_EVENT_CATEGORIES: ReadonlyArray<{
  value: LifeEventCategory;
  label: string;
}> = [
  { value: "milestone", label: "Milestone" },
  { value: "work", label: "Work" },
  { value: "education", label: "Education" },
  { value: "relationship", label: "Relationship" },
  { value: "home", label: "Home & Move" },
];

export const MAX_HOBBIES = 12;
export const MAX_LIFE_EVENTS = 10;

export function createDefaultFacebookPageAddons(): FacebookPageAddons {
  return {
    enabledSections: {
      page_category: false,
      intro: false,
      featured: false,
      hobbies: false,
      life_events: false,
      favorites: false,
      page_action: false,
    },
    pageCategory: "",
    intro: {
      work: "",
      education: "",
      livesIn: "",
      hometown: "",
      relationshipStatus: "",
      nickname: "",
    },
    hobbies: [],
    featured: {
      title: "",
      note: "",
      linkLabel: "",
      linkUrl: "",
    },
    lifeEvents: [],
    favorites: {
      music: "",
      movies: "",
      games: "",
      sports: "",
    },
    pageAction: {
      hours: "",
      location: "",
      contactEmail: "",
      ctaLabel: "",
      ctaUrl: "",
    },
  };
}

/** Allow http(s) links only; rejects javascript:/vbscript:/data: URIs. */
export function sanitizePageHttpUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300 || /[<>]/.test(trimmed)) return "";
  if (/^(javascript|vbscript|data):/i.test(trimmed)) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname.includes(".")) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function normalizeRelationshipStatus(raw: unknown): RelationshipStatus {
  const val = cleanText(raw, 40);
  const found = RELATIONSHIP_STATUS_OPTIONS.find((item) => item.value === val);
  return found ? found.value : "";
}

function normalizeLifeEventCategory(raw: unknown): LifeEventCategory {
  if (
    raw === "work" ||
    raw === "education" ||
    raw === "relationship" ||
    raw === "home" ||
    raw === "milestone"
  ) {
    return raw;
  }
  return "milestone";
}

export function normalizeHobbies(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const label = cleanText(item, 32);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= MAX_HOBBIES) break;
  }
  return out;
}

export function normalizeLifeEvents(raw: unknown): FacebookLifeEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: FacebookLifeEvent[] = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = cleanText(rec["title"], 80);
    const description = cleanText(rec["description"], 160);
    const year = cleanText(rec["year"], 24);
    if (!title && !description) continue;
    out.push({
      id: cleanText(rec["id"], 48) || `event-${idx + 1}`,
      title: title || description.slice(0, 60),
      category: normalizeLifeEventCategory(rec["category"]),
      year,
      description,
    });
    if (out.length >= MAX_LIFE_EVENTS) break;
  }
  return out;
}

export function normalizeFacebookPageAddons(raw: unknown): FacebookPageAddons {
  const base = createDefaultFacebookPageAddons();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const obj = raw as Record<string, unknown>;
  const enabledRaw =
    obj["enabledSections"] &&
    typeof obj["enabledSections"] === "object" &&
    !Array.isArray(obj["enabledSections"])
      ? (obj["enabledSections"] as Record<string, unknown>)
      : {};
  const introRaw =
    obj["intro"] && typeof obj["intro"] === "object" && !Array.isArray(obj["intro"])
      ? (obj["intro"] as Record<string, unknown>)
      : {};
  const featuredRaw =
    obj["featured"] && typeof obj["featured"] === "object" && !Array.isArray(obj["featured"])
      ? (obj["featured"] as Record<string, unknown>)
      : {};
  const favRaw =
    obj["favorites"] && typeof obj["favorites"] === "object" && !Array.isArray(obj["favorites"])
      ? (obj["favorites"] as Record<string, unknown>)
      : {};
  const actionRaw =
    obj["pageAction"] && typeof obj["pageAction"] === "object" && !Array.isArray(obj["pageAction"])
      ? (obj["pageAction"] as Record<string, unknown>)
      : {};

  return {
    enabledSections: {
      page_category: Boolean(enabledRaw["page_category"]),
      intro: Boolean(enabledRaw["intro"]),
      featured: Boolean(enabledRaw["featured"]),
      hobbies: Boolean(enabledRaw["hobbies"]),
      life_events: Boolean(enabledRaw["life_events"]),
      favorites: Boolean(enabledRaw["favorites"]),
      page_action: Boolean(enabledRaw["page_action"]),
    },
    pageCategory: cleanText(obj["pageCategory"], 40),
    intro: {
      work: cleanText(introRaw["work"], 100),
      education: cleanText(introRaw["education"], 100),
      livesIn: cleanText(introRaw["livesIn"], 80),
      hometown: cleanText(introRaw["hometown"], 80),
      relationshipStatus: normalizeRelationshipStatus(introRaw["relationshipStatus"]),
      nickname: cleanText(introRaw["nickname"], 50),
    },
    hobbies: normalizeHobbies(obj["hobbies"]),
    featured: {
      title: cleanText(featuredRaw["title"], 80),
      note: cleanText(featuredRaw["note"], 200),
      linkLabel: cleanText(featuredRaw["linkLabel"], 40),
      linkUrl: sanitizePageHttpUrl(featuredRaw["linkUrl"]),
    },
    lifeEvents: normalizeLifeEvents(obj["lifeEvents"]),
    favorites: {
      music: cleanText(favRaw["music"], 80),
      movies: cleanText(favRaw["movies"], 80),
      games: cleanText(favRaw["games"], 80),
      sports: cleanText(favRaw["sports"], 80),
    },
    pageAction: {
      hours: cleanText(actionRaw["hours"], 60),
      location: cleanText(actionRaw["location"], 80),
      contactEmail: cleanText(actionRaw["contactEmail"], 100),
      ctaLabel: cleanText(actionRaw["ctaLabel"], 40),
      ctaUrl: sanitizePageHttpUrl(actionRaw["ctaUrl"]),
    },
    updated_at: typeof obj["updated_at"] === "string" ? obj["updated_at"] : undefined,
  };
}

export function extractFacebookPageAddons(links: unknown): FacebookPageAddons {
  if (!links || typeof links !== "object" || Array.isArray(links)) {
    return createDefaultFacebookPageAddons();
  }
  const rec = links as Record<string, unknown>;
  return normalizeFacebookPageAddons(rec[FACEBOOK_PAGE_ADDONS_KEY]);
}

export function hasSectionContent(
  addons: FacebookPageAddons,
  section: FacebookSectionKey,
): boolean {
  switch (section) {
    case "page_category":
      return Boolean(addons.pageCategory);
    case "intro":
      return Boolean(
        addons.intro.work ||
        addons.intro.education ||
        addons.intro.livesIn ||
        addons.intro.hometown ||
        addons.intro.relationshipStatus ||
        addons.intro.nickname,
      );
    case "featured":
      return Boolean(addons.featured.title || addons.featured.note || addons.featured.linkUrl);
    case "hobbies":
      return addons.hobbies.length > 0;
    case "life_events":
      return addons.lifeEvents.length > 0;
    case "favorites":
      return Boolean(
        addons.favorites.music ||
        addons.favorites.movies ||
        addons.favorites.games ||
        addons.favorites.sports,
      );
    case "page_action":
      return Boolean(
        addons.pageAction.hours ||
        addons.pageAction.location ||
        addons.pageAction.contactEmail ||
        addons.pageAction.ctaUrl,
      );
  }
}

export function hasVisibleFacebookPageAddons(addons: FacebookPageAddons): boolean {
  const keys: FacebookSectionKey[] = [
    "page_category",
    "intro",
    "featured",
    "hobbies",
    "life_events",
    "favorites",
    "page_action",
  ];
  return keys.some((k) => addons.enabledSections[k] && hasSectionContent(addons, k));
}

export function validateFacebookPageAddons(
  input: FacebookPageAddons,
): { valid: true; data: FacebookPageAddons } | { valid: false; error: string } {
  const textChecks: Array<[string, string]> = [
    [input.pageCategory, "page category"],
    [input.intro.work, "work"],
    [input.intro.education, "education"],
    [input.intro.livesIn, "current city"],
    [input.intro.hometown, "hometown"],
    [input.intro.nickname, "nickname"],
    [input.featured.title, "featured title"],
    [input.featured.note, "featured note"],
    [input.featured.linkLabel, "featured link label"],
    [input.favorites.music, "favorite music"],
    [input.favorites.movies, "favorite movies"],
    [input.favorites.games, "favorite games"],
    [input.favorites.sports, "favorite sports"],
    [input.pageAction.hours, "hours"],
    [input.pageAction.location, "location"],
    [input.pageAction.ctaLabel, "action button label"],
  ];

  for (const hobby of input.hobbies) {
    textChecks.push([hobby, "hobby"]);
  }
  for (const ev of input.lifeEvents) {
    textChecks.push([ev.title, "life event title"]);
    textChecks.push([ev.year, "life event date"]);
    textChecks.push([ev.description, "life event note"]);
  }

  for (const [value, label] of textChecks) {
    const res = checkCustomizationTextSafety(value, label);
    if (!res.safe) {
      return { valid: false, error: res.reason ?? `Invalid ${label}` };
    }
  }

  if (input.featured.linkUrl.trim() && !sanitizePageHttpUrl(input.featured.linkUrl)) {
    return { valid: false, error: "Featured link must be a valid website URL." };
  }
  if (input.pageAction.ctaUrl.trim() && !sanitizePageHttpUrl(input.pageAction.ctaUrl)) {
    return { valid: false, error: "Action button link must be a valid website URL." };
  }
  const email = input.pageAction.contactEmail.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { valid: false, error: "Enter a valid contact email address." };
  }

  const normalized = normalizeFacebookPageAddons({
    ...input,
    updated_at: new Date().toISOString(),
  });
  return { valid: true, data: normalized };
}

export async function saveFacebookPageAddons(
  userId: string,
  input: FacebookPageAddons,
): Promise<{ ok: boolean; data?: FacebookPageAddons; error?: string }> {
  if (!userId) return { ok: false, error: "Sign in to update your page" };
  const validation = validateFacebookPageAddons(input);
  if (!validation.valid) {
    return { ok: false, error: validation.error };
  }

  const nextAddons = validation.data;
  try {
    const { data: row, error: readError } = await supabase
      .from("profiles")
      .select("links")
      .eq("id", userId)
      .maybeSingle();

    if (readError) {
      return { ok: false, error: readError.message };
    }

    const existingLinks =
      row?.links && typeof row.links === "object" && !Array.isArray(row.links)
        ? (row.links as Record<string, unknown>)
        : {};

    const nextLinks: Record<string, unknown> = {
      ...existingLinks,
      [FACEBOOK_PAGE_ADDONS_KEY]: nextAddons,
    };

    const { error: updateError } = await supabase
      .from("profiles")
      .update({ links: nextLinks as never })
      .eq("id", userId);

    if (updateError) {
      return { ok: false, error: updateError.message };
    }

    refreshProfile();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(FACEBOOK_PAGE_ADDONS_CHANGED_EVENT, {
          detail: { userId, data: nextAddons },
        }),
      );
    }

    return { ok: true, data: nextAddons };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't save page sections" };
  }
}
