import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isImageUrl, type Video } from "@/lib/loop";
import { useCompressedThumbnail } from "@/lib/thumbnailCache";
import type { InboxActor, NotificationRow } from "@/lib/inboxNotifications";
import type { FollowRequestRow } from "@/lib/privateAccount";

function VideoThumbnail({ video }: { video: Video }) {
  const isTikTok = Boolean(video.is_tiktok && video.tiktok_id);
  const [failed, setFailed] = useState(false);

  const isImage =
    isImageUrl(video.video_url) || /\.(jpe?g|png|webp|gif|avif)$/i.test(video.video_url);

  const src = useCompressedThumbnail(video.video_url, {
    isVideo: !isImage,
    maxDim: 160,
    enabled: Boolean(video.video_url && !isTikTok),
  });

  return (
    <div className="relative flex h-14 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/15 bg-black/50">
      {src && !failed && !isTikTok ? (
        isImage ? (
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <video
            src={`${src}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover"
          />
        )
      ) : (
        <Play className="h-4 w-4 text-white/75" aria-hidden />
      )}
    </div>
  );
}

function typeBadge(type: string | null): string {
  switch (type) {
    case "like":
      return "❤️";
    case "follow":
    case "follow_request":
      return "👤";
    case "gift":
      return "🎁";
    case "repost":
      return "🔁";
    default:
      return "💬";
  }
}

export function InboxNotificationCard({
  notification,
  actor,
  video,
  onSelect,
  pendingRequest,
  responding = false,
  onRespondFollowRequest,
}: {
  notification: NotificationRow;
  actor?: InboxActor | undefined;
  video?: Video | undefined;
  onSelect: (notification: NotificationRow) => void;
  pendingRequest?: FollowRequestRow | undefined;
  responding?: boolean;
  onRespondFollowRequest?: (req: FollowRequestRow, accept: boolean) => void;
}) {
  const isFollow = notification.type === "follow" || notification.type === "follow_request";
  const showFollowActions = Boolean(
    notification.type === "follow_request" && pendingRequest && onRespondFollowRequest,
  );
  const showVideoThumb = Boolean(
    notification.video_id &&
    (notification.type === "like" ||
      notification.type === "comment" ||
      notification.type === "repost" ||
      notification.type === "gift"),
  );
  const initial = (actor?.handle ?? "").replace(/^@/, "").trim().charAt(0).toUpperCase();
  const avatarSrc = useCompressedThumbnail(actor?.avatar_url, {
    maxDim: 120,
    enabled: Boolean(actor?.avatar_url),
  });

  const cardClass = `flex w-full items-center gap-3 rounded-xl border bg-card p-4 text-left text-card-foreground ${
    notification.read ? "opacity-75" : ""
  }`;

  const avatarAndText = (
    <>
      <div className="relative h-11 w-11 shrink-0">
        {avatarSrc ? (
          <img
            src={avatarSrc}
            alt={actor?.handle ? `@${actor.handle}` : "Profile picture"}
            loading="lazy"
            decoding="async"
            className="h-11 w-11 rounded-full object-cover"
          />
        ) : isFollow && initial ? (
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary font-display text-sm uppercase text-primary-foreground">
            {initial}
          </div>
        ) : (
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-black/20 text-lg">
            {typeBadge(notification.type)}
          </div>
        )}
        {avatarSrc && !isFollow && (
          <span
            aria-hidden
            className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[10px] ring-1 ring-white/20"
          >
            {typeBadge(notification.type)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug">{notification.text}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {notification.created_at ? new Date(notification.created_at).toLocaleString() : ""}
        </p>
      </div>
    </>
  );

  if (showFollowActions && pendingRequest && onRespondFollowRequest) {
    return (
      <div className={cardClass}>
        <button
          type="button"
          onClick={() => onSelect(notification)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
        >
          {avatarAndText}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            disabled={responding}
            onClick={() => onRespondFollowRequest(pendingRequest, true)}
            className="h-8 rounded-full bg-white px-3 text-xs font-bold text-black"
          >
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={responding}
            onClick={() => onRespondFollowRequest(pendingRequest, false)}
            className="h-8 rounded-full border-white/25 bg-transparent px-3 text-xs font-semibold text-white"
          >
            Decline
          </Button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(notification)}
      className={`${cardClass} cursor-pointer`}
    >
      {avatarAndText}

      {!notification.read && <div className="h-2 w-2 shrink-0 rounded-full bg-primary" />}

      {showVideoThumb &&
        (video ? (
          <VideoThumbnail video={video} />
        ) : (
          <div className="flex h-14 w-11 shrink-0 items-center justify-center rounded-md border border-white/15 bg-black/50">
            <Play className="h-4 w-4 text-white/50" aria-hidden />
          </div>
        ))}
    </button>
  );
}
