import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { resolveAvatarUrl } from "@/components/EditProfileDialog";
import { normalizeHexColor, type TopFriendProfile } from "@/lib/profileCustomization";

function FriendAvatar({
  avatarUrl,
  handle,
  displayName,
}: {
  avatarUrl: string | null;
  handle: string;
  displayName: string | null;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    void resolveAvatarUrl(avatarUrl)
      .then((u) => {
        if (alive) setSrc(u);
      })
      .catch(() => {
        if (alive) setSrc(null);
      });
    return () => {
      alive = false;
    };
  }, [avatarUrl]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={displayName || handle}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <span className="flex h-full w-full items-center justify-center text-sm font-bold uppercase text-white">
      {(displayName || handle || "?").charAt(0)}
    </span>
  );
}

type Props = {
  friends: TopFriendProfile[];
  accentColor?: string;
  textColor?: string;
  needsDarkPanel?: boolean;
  hasMediaBackground?: boolean;
  previewOnly?: boolean;
  compact?: boolean;
};

/**
 * MySpace-style "Top Friends" (Top 8) row. Tapping any friend goes to `/u/:username`.
 */
export function TopFriendsRow({
  friends,
  accentColor = "#fe2c55",
  textColor = "#ffffff",
  needsDarkPanel = false,
  hasMediaBackground = false,
  previewOnly = false,
  compact = false,
}: Props) {
  if (friends.length === 0) return null;
  const safeAccent = normalizeHexColor(accentColor, "#fe2c55");

  return (
    <section
      data-testid="top-friends-row"
      aria-label="Top Friends"
      className={`rounded-2xl border p-3 sm:p-3.5 [text-shadow:0_1px_3px_rgba(0,0,0,0.85)] ${
        hasMediaBackground ? "bg-black/15" : needsDarkPanel ? "bg-black/45" : "bg-black/20"
      }`}
      style={{ borderColor: `${safeAccent}55`, color: textColor }}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold" style={{ color: textColor }}>
          <Users className="h-4 w-4 shrink-0" style={{ color: safeAccent }} aria-hidden />
          <span>Top Friends</span>
        </h2>
        <span
          className="text-xs font-semibold tabular-nums opacity-80"
          style={{ color: textColor }}
        >
          {friends.length} / 8
        </span>
      </div>

      <div className={compact ? "grid grid-cols-4 gap-2" : "grid grid-cols-4 gap-2 sm:grid-cols-8"}>
        {friends.slice(0, 8).map((friend) => {
          const cardContent = (
            <>
              <div
                className="aspect-square w-12 overflow-hidden rounded-xl border-2 bg-zinc-900 sm:w-14"
                style={{ borderColor: safeAccent }}
              >
                <FriendAvatar
                  avatarUrl={friend.avatar_url}
                  handle={friend.handle}
                  displayName={friend.display_name}
                />
              </div>
              <span
                className="mt-1 w-full truncate text-center text-[11px] font-semibold leading-tight"
                style={{ color: textColor }}
              >
                {friend.display_name || `@${friend.handle}`}
              </span>
              <span className="w-full truncate text-center text-[10px] opacity-70">
                @{friend.handle}
              </span>
            </>
          );

          if (previewOnly) {
            return (
              <div
                key={friend.handle}
                className="flex min-h-[44px] min-w-0 flex-col items-center rounded-lg p-1"
              >
                {cardContent}
              </div>
            );
          }

          return (
            <Link
              key={friend.handle}
              to="/u/$username"
              params={{ username: friend.handle }}
              className="flex min-h-[44px] min-w-0 flex-col items-center rounded-lg p-1"
            >
              {cardContent}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
