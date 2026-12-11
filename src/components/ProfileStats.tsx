import { formatProfileCount, type ProfileCounts } from "@/lib/profile";

type Props = {
  counts: ProfileCounts | null;
  username: string;
  onOpenFollowers?: () => void;
  onOpenFollowing?: () => void;
  align?: "center" | "start";
  textColor?: string | undefined;
};

/**
 * Profile header numbers.
 *
 * Every value here is the *same* exact count the tabs use — they are passed in
 * as one `counts` object, never recomputed from fetched arrays:
 *
 *   videos        = Videos tab total
 *   likes         = Liked tab total (likes this profile GAVE)
 *   likesReceived = separate stat, likes their videos earned
 *   followers / following = exact follow counts
 *
 * Display is TikTok-style: compact ("1542" -> "1.5K") in the header, with the
 * full number in `title`. The tabs show the exact number, but both read from
 * the same source, so "1.5K" and "1542" can never contradict each other.
 */
export function ProfileStats({
  counts,
  username,
  onOpenFollowers,
  onOpenFollowing,
  align = "center",
  textColor,
}: Props) {
  const ready = counts !== null;
  const videos = counts?.videos ?? 0;
  const likes = counts?.likes ?? 0;
  const likesReceived = counts?.likesReceived ?? 0;
  const followers = counts?.followers ?? 0;
  const following = counts?.following ?? 0;
  const labelClass = textColor
    ? "block text-[11px] leading-tight opacity-75"
    : "block text-[11px] leading-tight text-white/60";

  return (
    <div
      className={`grid w-full max-w-md grid-cols-5 gap-1 text-center ${
        align === "start" ? "" : "mx-auto"
      }`}
      style={textColor ? { color: textColor } : undefined}
    >
      <span className="flex min-w-0 flex-col items-center justify-start" title={`${videos} videos`}>
        <b className="block text-base tabular-nums">{ready ? formatProfileCount(videos) : "-"}</b>
        <span className={labelClass}>videos</span>
      </span>
      <span
        className="flex min-w-0 flex-col items-center justify-start"
        title={`${likes} likes given`}
      >
        <b className="block text-base tabular-nums">{ready ? formatProfileCount(likes) : "-"}</b>
        <span className={labelClass}>likes</span>
      </span>
      <span
        className="flex min-w-0 flex-col items-center justify-start"
        title={`${likesReceived} likes received`}
      >
        <b className="block text-base tabular-nums">
          {ready ? formatProfileCount(likesReceived) : "-"}
        </b>
        <span className={labelClass}>likes received</span>
      </span>
      <button
        type="button"
        onClick={onOpenFollowers}
        className="flex min-w-0 flex-col items-center justify-start rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`View accounts following @${username}`}
        title={`${followers} followers`}
      >
        <b className="block text-base tabular-nums">
          {ready ? formatProfileCount(followers) : "-"}
        </b>
        <span className={labelClass}>followers</span>
      </button>
      <button
        type="button"
        onClick={onOpenFollowing}
        className="flex min-w-0 flex-col items-center justify-start rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`View accounts @${username} is following`}
        title={`${following} following`}
      >
        <b className="block text-base tabular-nums">
          {ready ? formatProfileCount(following) : "-"}
        </b>
        <span className={labelClass}>following</span>
      </button>
    </div>
  );
}
