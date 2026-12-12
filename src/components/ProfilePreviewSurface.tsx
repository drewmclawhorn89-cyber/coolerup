import { useEffect, useRef, useState } from "react";
import {
  Film,
  Grid3x3,
  Heart,
  MessageCircle,
  Repeat2,
  UserRoundPlus,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ProfileSongPlayer } from "@/components/ProfileSongPlayer";
import { TopFriendsRow } from "@/components/TopFriendsRow";
import {
  bioFontClassName,
  getContrastTextForAccent,
  getReadableProfileTextColor,
  needsContrastOverlay,
  normalizeHexColor,
  resolveBackgroundMediaUrl,
  sanitizeMediaUrl,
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
  /** Compact mode renders single-column inside narrow sidebar preview panels. */
  compact?: boolean;
};

function directMediaUrl(raw: string | null | undefined): string | null {
  const clean = sanitizeMediaUrl(raw);
  if (!clean) return null;
  if (clean.includes("/object/public/videos/")) return null;
  if (/^(https?:|blob:|data:)/i.test(clean)) return clean;
  return null;
}

/**
 * Interactive profile preview rendered inside `[Customize Profile]` live panel
 * and `[Preview]` modal so users see their banner, background, contrast scrim,
 * bio font, song player, Top Friends row, accent buttons, and Classic vs MySpace
 * layout cleanly on every screen size.
 */
export function ProfilePreviewSurface({
  customization,
  username,
  displayName,
  bio,
  avatarUrl,
  topFriends,
  compact = false,
}: Props) {
  const directBg = directMediaUrl(customization.background_value);
  const directBanner = directMediaUrl(customization.banner_image_url);

  const [bgMediaUrl, setBgMediaUrl] = useState<string | null>(directBg);
  const [bannerUrl, setBannerUrl] = useState<string | null>(directBanner);
  const [bgFailed, setBgFailed] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [bgMuted, setBgMuted] = useState(true);

  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const bannerVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    setBgFailed(false);
    if (
      (customization.background_type === "image" || customization.background_type === "video") &&
      customization.background_value
    ) {
      if (directBg) {
        setBgMediaUrl(directBg);
        return;
      }
      void resolveBackgroundMediaUrl(customization.background_value)
        .then((u) => {
          if (alive) setBgMediaUrl(u);
        })
        .catch(() => {
          if (alive) setBgMediaUrl(null);
        });
    } else {
      setBgMediaUrl(null);
    }
    return () => {
      alive = false;
    };
  }, [customization.background_type, customization.background_value, directBg]);

  useEffect(() => {
    let alive = true;
    setBannerFailed(false);
    if (!customization.banner_image_url) {
      setBannerUrl(null);
      return;
    }
    if (directBanner) {
      setBannerUrl(directBanner);
      return;
    }
    void resolveProfileCoverUrl(customization.banner_image_url)
      .then((u) => {
        if (alive) setBannerUrl(u ?? customization.banner_image_url);
      })
      .catch(() => {
        if (alive) setBannerUrl(null);
      });
    return () => {
      alive = false;
    };
  }, [customization.banner_image_url, directBanner]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  useEffect(() => {
    setBgMuted(true);
  }, [customization.background_type, customization.background_value]);

  useEffect(() => {
    if (customization.background_type !== "video" || !bgMediaUrl || bgFailed) return;
    const el = bgVideoRef.current;
    if (!el) return;
    el.defaultMuted = bgMuted;
    el.muted = bgMuted;
    el.volume = bgMuted ? 0 : 1;
    el.playsInline = true;
    try {
      const p = el.play?.();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* autoplay unsupported */
    }
  }, [customization.background_type, bgMediaUrl, bgFailed, bgMuted]);

  const handleTogglePreviewSound = () => {
    const nextMuted = !bgMuted;
    setBgMuted(nextMuted);
    const el = bgVideoRef.current;
    if (!el) return;
    el.defaultMuted = nextMuted;
    el.muted = nextMuted;
    el.volume = nextMuted ? 0 : 1;
    el.playsInline = true;
    if (!nextMuted) {
      try {
        const p = el.play?.();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch {
        /* autoplay unsupported */
      }
    }
  };

  const bgColor =
    customization.background_type === "color"
      ? normalizeHexColor(customization.background_color, "#000000")
      : "#000000";
  const textColor = getReadableProfileTextColor(customization);
  const accentColor = normalizeHexColor(customization.accent_color, "#fe2c55");
  const followTextColor = getContrastTextForAccent(accentColor);
  const showScrim = needsContrastOverlay(customization);
  const hasMediaBg =
    customization.background_type === "image" || customization.background_type === "video";
  const isMySpace = customization.layout_style === "myspace";
  const activeBgUrl = bgFailed ? null : (bgMediaUrl ?? directBg);
  const activeBannerUrl = bannerFailed ? null : (bannerUrl ?? directBanner);
  const bannerIsVideo = Boolean(activeBannerUrl && isVideoCoverUrl(activeBannerUrl));

  const headerAndBio = (
    <div
      className={`min-w-0 space-y-3 [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] ${
        isMySpace
          ? `rounded-2xl border border-white/15 p-3 sm:p-4 ${
              hasMediaBg ? "bg-black/15" : showScrim ? "bg-black/45" : "bg-black/20"
            }`
          : hasMediaBg
            ? "rounded-2xl bg-black/15 p-3 sm:p-4"
            : showScrim
              ? "rounded-2xl bg-black/45 p-3 sm:p-4"
              : ""
      }`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-zinc-900 text-lg font-bold uppercase text-white sm:h-16 sm:w-16 sm:text-xl"
          style={{ borderColor: accentColor }}
        >
          {avatarUrl && !avatarFailed ? (
            <img
              src={avatarUrl}
              alt={displayName}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            (displayName || username || "?").charAt(0)
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-bold sm:text-lg" style={{ color: textColor }}>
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
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border bg-black/20 px-4 py-2 text-xs font-bold"
          style={{ borderColor: `${accentColor}88`, color: textColor }}
        >
          <MessageCircle className="h-3.5 w-3.5" /> Message
        </button>
      </div>
    </div>
  );

  const sampleGrid = (
    <div className="min-w-0 space-y-3">
      <div
        className="grid grid-cols-4 border-b text-xs font-semibold"
        style={{ borderColor: `${accentColor}44`, color: textColor }}
      >
        <div
          className="flex items-center justify-center gap-1 truncate border-b-2 py-2"
          style={{ borderColor: accentColor }}
        >
          <Grid3x3 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Videos</span>
        </div>
        <div className="flex items-center justify-center gap-1 truncate py-2 opacity-70">
          <Film className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Full</span>
        </div>
        <div className="flex items-center justify-center gap-1 truncate py-2 opacity-70">
          <Repeat2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Reposts</span>
        </div>
        <div className="flex items-center justify-center gap-1 truncate py-2 opacity-70">
          <Heart className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Liked</span>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <div
            key={n}
            className="flex aspect-[3/4] items-end rounded-lg border border-white/10 bg-zinc-900/40 p-2"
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
      {customization.background_type === "image" && activeBgUrl && (
        <img
          src={activeBgUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBgFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {customization.background_type === "video" && activeBgUrl && (
        <video
          ref={bgVideoRef}
          src={activeBgUrl}
          autoPlay
          loop
          muted={bgMuted}
          playsInline
          disablePictureInPicture
          preload="auto"
          onLoadedData={() => {
            const el = bgVideoRef.current;
            if (!el) return;
            el.defaultMuted = bgMuted;
            el.muted = bgMuted;
            el.volume = bgMuted ? 0 : 1;
            el.playsInline = true;
            try {
              const p = el.play?.();
              if (p && typeof p.catch === "function") p.catch(() => {});
            } catch {
              /* autoplay unsupported */
            }
          }}
          onError={() => setBgFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      )}
      {showScrim && (
        <div
          className={`pointer-events-none absolute inset-0 ${
            hasMediaBg ? "bg-black/15" : "bg-black/45"
          }`}
        />
      )}

      {customization.background_type === "video" && activeBgUrl && (
        <button
          type="button"
          onClick={handleTogglePreviewSound}
          aria-label={bgMuted ? "Turn on preview video sound" : "Mute preview video sound"}
          className="absolute right-2.5 top-2.5 z-20 inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/25 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-white"
        >
          {bgMuted ? (
            <>
              <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Sound</span>
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Sound on</span>
            </>
          )}
        </button>
      )}

      <div className="relative z-10">
        {/* Top Banner */}
        <div className="relative h-24 w-full overflow-hidden bg-zinc-900 sm:h-32">
          {activeBannerUrl ? (
            bannerIsVideo ? (
              <video
                ref={bannerVideoRef}
                src={activeBannerUrl}
                autoPlay
                loop
                muted
                playsInline
                disablePictureInPicture
                preload="auto"
                onLoadedData={() => {
                  const el = bannerVideoRef.current;
                  if (!el) return;
                  el.defaultMuted = true;
                  el.muted = true;
                  el.playsInline = true;
                  try {
                    const p = el.play?.();
                    if (p && typeof p.catch === "function") p.catch(() => {});
                  } catch {
                    /* autoplay unsupported */
                  }
                }}
                onError={() => setBannerFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <img
                src={activeBannerUrl}
                alt="Banner preview"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setBannerFailed(true)}
                className="h-full w-full object-cover"
              />
            )
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-black text-xs text-white/50">
              Default Coolerup Banner
            </div>
          )}
        </div>

        <div className="space-y-4 p-3 sm:p-4">
          {customization.show_top_friends && topFriends.length > 0 && (
            <TopFriendsRow
              friends={topFriends}
              accentColor={accentColor}
              textColor={textColor}
              needsDarkPanel={showScrim}
              hasMediaBackground={hasMediaBg}
              previewOnly
              compact={compact}
            />
          )}

          {isMySpace && !compact ? (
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
