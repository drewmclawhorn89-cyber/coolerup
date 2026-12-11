import { useEffect, useState } from "react";
import { Film, Grid3x3, Heart, MessageCircle, Repeat2, UserRoundPlus } from "lucide-react";
import { ProfileSongPlayer } from "@/components/ProfileSongPlayer";
import { TopFriendsRow } from "@/components/TopFriendsRow";
import {
  bioFontClassName,
  getContrastTextForAccent,
  getReadableProfileTextColor,
  needsContrastOverlay,
  normalizeHexColor,
  resolveBackgroundMediaUrl,
  type ProfileCustomization,
  type TopFriendProfile,
} from "@/lib/profileCustomization";
import { isVideoCoverUrl, resolveProfileCoverUrl } from "@/lib/profileCover";

type Props = {
  customization: ProfileCustomization;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  topFriends: TopFriendProfile[];
};

/**
 * Interactive profile preview rendered inside `[Customize Profile] > [Preview]`
 * so users see their banner, background, contrast scrim, bio font, song player,
 * Top Friends row, accent buttons, and Classic vs MySpace layout before saving.
 */
export function ProfilePreviewSurface({
  customization,
  username,
  displayName,
  bio,
  avatarUrl,
  topFriends,
}: Props) {
  const [bgMediaUrl, setBgMediaUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (
      (customization.background_type === "image" || customization.background_type === "video") &&
      customization.background_value
    ) {
      void resolveBackgroundMediaUrl(customization.background_value).then((u) => {
        if (alive) setBgMediaUrl(u);
      });
    } else {
      setBgMediaUrl(null);
    }
    return () => {
      alive = false;
    };
  }, [customization.background_type, customization.background_value]);

  useEffect(() => {
    let alive = true;
    if (!customization.banner_image_url) {
      setBannerUrl(null);
      return;
    }
    void resolveProfileCoverUrl(customization.banner_image_url).then((u) => {
      if (alive) setBannerUrl(u ?? customization.banner_image_url);
    });
    return () => {
      alive = false;
    };
  }, [customization.banner_image_url]);

  const bgColor =
    customization.background_type === "color"
      ? normalizeHexColor(customization.background_color, "#000000")
      : "#000000";
  const textColor = getReadableProfileTextColor(customization);
  const accentColor = normalizeHexColor(customization.accent_color, "#fe2c55");
  const followTextColor = getContrastTextForAccent(accentColor);
  const showScrim = needsContrastOverlay(customization);
  const isMySpace = customization.layout_style === "myspace";
  const bannerIsVideo = Boolean(bannerUrl && isVideoCoverUrl(bannerUrl));

  const headerAndBio = (
    <div
      className={`space-y-3 ${
        isMySpace
          ? `rounded-2xl border border-white/15 p-4 ${showScrim ? "bg-black/65" : "bg-black/35"}`
          : showScrim
            ? "rounded-2xl bg-black/55 p-4"
            : ""
      }`}
    >
      <div className="flex items-center gap-3">
        <div
          className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-zinc-900 text-xl font-bold uppercase text-white"
          style={{ borderColor: accentColor }}
        >
          {avatarUrl ? (
            <img src={avatarUrl} alt={displayName} className="h-full w-full object-cover" />
          ) : (
            (displayName || username || "?").charAt(0)
          )}
        </div>
        <div className="min-w-0">
          <h3 className="truncate text-lg font-bold" style={{ color: textColor }}>
            {displayName || `@${username}`}
          </h3>
          <p className="truncate text-xs opacity-80" style={{ color: textColor }}>
            @{username}
          </p>
          {customization.profile_song_name && (
            <p className="mt-0.5 truncate text-xs font-semibold" style={{ color: accentColor }}>
              ♫ {customization.profile_song_name}
            </p>
          )}
        </div>
      </div>

      {customization.profile_song_url && customization.profile_song_name && (
        <ProfileSongPlayer
          songUrl={customization.profile_song_url}
          songName={customization.profile_song_name}
          accentColor={accentColor}
          textColor={textColor}
        />
      )}

      <p
        className={`break-words text-sm leading-relaxed ${bioFontClassName(customization.bio_font)}`}
        style={{ color: textColor }}
      >
        {bio?.trim() || "This is how your bio looks with your selected font and colors."}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold"
          style={{ backgroundColor: accentColor, color: followTextColor }}
        >
          <UserRoundPlus className="h-3.5 w-3.5" /> Follow
        </button>
        <button
          type="button"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border bg-black/40 px-4 py-2 text-xs font-bold"
          style={{ borderColor: `${accentColor}88`, color: textColor }}
        >
          <MessageCircle className="h-3.5 w-3.5" /> Message
        </button>
      </div>
    </div>
  );

  const sampleGrid = (
    <div className="space-y-3">
      <div
        className="grid grid-cols-4 border-b text-xs font-semibold"
        style={{ borderColor: `${accentColor}44`, color: textColor }}
      >
        <div
          className="flex items-center justify-center gap-1 border-b-2 py-2"
          style={{ borderColor: accentColor }}
        >
          <Grid3x3 className="h-3.5 w-3.5" /> Videos
        </div>
        <div className="flex items-center justify-center gap-1 py-2 opacity-70">
          <Film className="h-3.5 w-3.5" /> Full
        </div>
        <div className="flex items-center justify-center gap-1 py-2 opacity-70">
          <Repeat2 className="h-3.5 w-3.5" /> Reposts
        </div>
        <div className="flex items-center justify-center gap-1 py-2 opacity-70">
          <Heart className="h-3.5 w-3.5" /> Liked
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <div
            key={n}
            className="flex aspect-[3/4] items-end rounded-lg border border-white/10 bg-zinc-900/70 p-2"
          >
            <span className="text-[10px] font-semibold text-white/75">Clip {n}</span>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      data-testid="profile-preview-surface"
      className="relative overflow-hidden rounded-2xl border border-white/15"
      style={{ backgroundColor: bgColor, color: textColor }}
    >
      {customization.background_type === "image" && bgMediaUrl && (
        <img
          src={bgMediaUrl}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {customization.background_type === "video" && bgMediaUrl && (
        <video
          src={bgMediaUrl}
          autoPlay
          loop
          muted
          playsInline
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {showScrim && (
        <div className="pointer-events-none absolute inset-0 bg-black/55 backdrop-blur-[1px]" />
      )}

      <div className="relative z-10">
        {/* Top Banner */}
        <div className="relative h-32 w-full overflow-hidden bg-zinc-900">
          {bannerUrl ? (
            bannerIsVideo ? (
              <video
                src={bannerUrl}
                autoPlay
                loop
                muted
                playsInline
                className="h-full w-full object-cover"
              />
            ) : (
              <img src={bannerUrl} alt="Banner preview" className="h-full w-full object-cover" />
            )
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-black text-xs text-white/50">
              Default Coolerup Banner
            </div>
          )}
        </div>

        <div className="space-y-4 p-4">
          {customization.show_top_friends && topFriends.length > 0 && (
            <TopFriendsRow
              friends={topFriends}
              accentColor={accentColor}
              textColor={textColor}
              needsDarkPanel={showScrim}
              previewOnly
            />
          )}

          {isMySpace ? (
            <div className="grid gap-4 md:grid-cols-[280px_minmax(0,1fr)] md:items-start">
              {headerAndBio}
              {sampleGrid}
            </div>
          ) : (
            <div className="space-y-4">
              {headerAndBio}
              {sampleGrid}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
