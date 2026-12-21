export const PROFILE_SECTIONS = [
  { key: "videos", label: "Videos and photos" },
  { key: "full_videos", label: "Full-length videos" },
  { key: "gifs", label: "GIFs and stickers" },
  { key: "reposts", label: "Reposts" },
] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number]["key"];
export type ProfileVisibility = Partial<Record<ProfileSection, "public" | "private">>;

export function readProfileVisibility(value: unknown): ProfileVisibility {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const visibility: ProfileVisibility = {};
  for (const { key } of PROFILE_SECTIONS) {
    if (record[key] === "private") visibility[key] = "private";
    else if (record[key] === "public") visibility[key] = "public";
  }
  return visibility;
}

export function canSeeProfileSection(
  value: unknown,
  section: ProfileSection,
  isOwn: boolean,
): boolean {
  return isOwn || readProfileVisibility(value)[section] !== "private";
}
