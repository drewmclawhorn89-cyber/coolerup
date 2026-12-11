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
  useEffect(() => {
    let alive = true;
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

  if (src) {
    return <img src={src} alt={displayName || handle} className="h-full w-full object-cover" />;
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
  previewOnly?: boolean;
};

/**
 * MySpace-style "Top Friends" (Top 8) row. Tapping any friend goes to `/u/:username`.
 */
export function TopFriendsRow({
  friends,
  accentColor = "#fe2c55",
  textColor = "#ffffff",
  needsDarkPanel = false,
  previewOnly = false,
}: Props) {
  if (friends.length === 0) return null;
  const safeAccent = normalizeHexColor(accentColor, "#fe2c55");

  return (
    <section
      data-testid="top-friends-row"
      aria-label="Top Friends"
      className={`rounded-2xl border p-3.5 ${
        needsDarkPanel ? "bg-black/65 backdrop-blur-sm" : "bg-black/35"
      }`}
      style={{ borderColor: `${safeAccent}55`, color: textColor }}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold" style={{ color: textColor }}>
          <Users className="h-4 w-4 shrink-0" style={{ color: safeAccent }} aria-hidden />
          <span>Top Friends</span>
        </h2>
        <span
          className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
          style={{ backgroundColor: `${safeAccent}26`, color: textColor }}
        >
          {friends.length}
        </span>
      </div>

      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
        {friends.slice(0, 8).map((friend) => {
          const cardContent = (
            <>
              <div
                className="h-14 w-14 overflow-hidden rounded-xl border-2 bg-zinc-900 sm:h-16 sm:w-16"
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
                className="flex min-w-0 flex-col items-center rounded-lg p-1"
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
              className="flex min-w-0 flex-col items-center rounded-lg p-1"
            >
              {cardContent}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
