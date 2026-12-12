import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { StoryViewer } from "@/components/StoryViewer";
import {
  fetchFollowingStories,
  STORIES_CHANGED_EVENT,
  STORY_SEEN_EVENT,
  type SharedPostStoryMeta,
  type StoryTrayGroup,
} from "@/lib/stories";

export function StoriesTray({
  followingHandles,
  ownHandle,
  ownAvatar,
  onOpenCreator,
  onOpenProfile,
  onOpenPost,
}: {
  followingHandles: string[];
  ownHandle?: string | null;
  ownAvatar?: string | null;
  onOpenCreator: () => void;
  onOpenProfile?: (handle: string) => void;
  onOpenPost?: (meta: SharedPostStoryMeta) => void;
}) {
  const [groups, setGroups] = useState<StoryTrayGroup[]>([]);
  const [viewerGroupIndex, setViewerGroupIndex] = useState<number | null>(null);

  const followingKey = followingHandles.join(",");

  const load = useCallback(async () => {
    try {
      const handles = followingKey ? followingKey.split(",").filter(Boolean) : [];
      const next = await fetchFollowingStories(handles, ownHandle);
      setGroups(next);
    } catch {
      setGroups([]);
    }
  }, [followingKey, ownHandle]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => {
      void load();
    };
    window.addEventListener(STORIES_CHANGED_EVENT, refresh);
    window.addEventListener(STORY_SEEN_EVENT, refresh);
    return () => {
      window.removeEventListener(STORIES_CHANGED_EVENT, refresh);
      window.removeEventListener(STORY_SEEN_EVENT, refresh);
    };
  }, [load]);

  const ownGroupIdx = groups.findIndex((g) => g.isOwn);
  const ownGroup = ownGroupIdx >= 0 ? groups[ownGroupIdx]! : null;
  const otherGroups = groups.filter((g) => !g.isOwn);

  if (!ownHandle && otherGroups.length === 0) return null;

  const activeGroup = viewerGroupIndex !== null ? (groups[viewerGroupIndex] ?? null) : null;

  return (
    <>
      <section aria-label="Stories" className="border-b border-white/10 bg-background/80">
        <div className="no-scrollbar flex items-start gap-3.5 overflow-x-auto px-4 py-3 touch-pan-x">
          {ownHandle && (
            <div className="flex w-[68px] shrink-0 flex-col items-center gap-1.5">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    if (ownGroup && ownGroup.stories.length > 0) {
                      setViewerGroupIndex(ownGroupIdx);
                    } else {
                      onOpenCreator();
                    }
                  }}
                  aria-label={ownGroup ? "View your story" : "Create story"}
                  className={`flex h-16 w-16 items-center justify-center rounded-full p-[2.5px] transition active:scale-95 ${
                    ownGroup
                      ? "bg-gradient-to-tr from-[#fe2c55] via-pink-500 to-cyan-400"
                      : "border border-white/20 bg-zinc-900"
                  }`}
                >
                  <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full border-2 border-background bg-zinc-800 text-lg font-bold uppercase text-white">
                    {ownAvatar ? (
                      <img src={ownAvatar} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (ownHandle[0]?.toUpperCase() ?? "?")
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCreator();
                  }}
                  aria-label="Add to your story"
                  className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground shadow"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="w-full truncate text-center text-[11px] font-medium text-white/85">
                {ownGroup ? "Your story" : "Create"}
              </span>
            </div>
          )}

          {otherGroups.map((group) => {
            const groupIdx = groups.findIndex((g) => g.username === group.username);
            return (
              <button
                key={group.username}
                type="button"
                onClick={() => setViewerGroupIndex(groupIdx)}
                aria-label={`View @${group.username}'s story`}
                className="flex w-[68px] shrink-0 flex-col items-center gap-1.5 transition active:scale-95"
              >
                <span
                  className={`flex h-16 w-16 items-center justify-center rounded-full p-[2.5px] ${
                    group.hasUnviewed
                      ? "bg-gradient-to-tr from-[#fe2c55] via-pink-500 to-cyan-400"
                      : "bg-zinc-600/80"
                  }`}
                >
                  <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full border-2 border-background bg-zinc-800 text-lg font-bold uppercase text-white">
                    {group.avatarUrl ? (
                      <img src={group.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      (group.username[0]?.toUpperCase() ?? "?")
                    )}
                  </span>
                </span>
                <span
                  className={`w-full truncate text-center text-[11px] ${
                    group.hasUnviewed ? "font-semibold text-white" : "text-white/60"
                  }`}
                >
                  @{group.username}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {activeGroup && activeGroup.stories.length > 0 && (
        <StoryViewer
          key={activeGroup.username}
          stories={activeGroup.stories}
          isOwn={activeGroup.isOwn}
          authorAvatar={activeGroup.avatarUrl}
          authorName={activeGroup.displayName}
          onAddStory={
            activeGroup.isOwn
              ? () => {
                  setViewerGroupIndex(null);
                  onOpenCreator();
                }
              : undefined
          }
          hasNextUser={viewerGroupIndex !== null && viewerGroupIndex + 1 < groups.length}
          hasPrevUser={viewerGroupIndex !== null && viewerGroupIndex > 0}
          onNextUser={() => {
            if (viewerGroupIndex !== null && viewerGroupIndex + 1 < groups.length) {
              setViewerGroupIndex(viewerGroupIndex + 1);
            } else {
              setViewerGroupIndex(null);
            }
          }}
          onPrevUser={() => {
            if (viewerGroupIndex !== null && viewerGroupIndex > 0) {
              setViewerGroupIndex(viewerGroupIndex - 1);
            }
          }}
          onClose={() => setViewerGroupIndex(null)}
          onDeleted={(id) => {
            setGroups((prev) =>
              prev
                .map((g) => ({
                  ...g,
                  stories: g.stories.filter((s) => s.id !== id),
                }))
                .filter((g) => g.stories.length > 0),
            );
          }}
          onLikeChange={(id, _liked, count) => {
            setGroups((prev) =>
              prev.map((g) => ({
                ...g,
                stories: g.stories.map((s) => (s.id === id ? { ...s, likes_count: count } : s)),
              })),
            );
          }}
          onViewChange={(id, viewsCount) => {
            setGroups((prev) =>
              prev.map((g) => ({
                ...g,
                stories: g.stories.map((s) =>
                  s.id === id && (s.views_count ?? 0) !== viewsCount
                    ? { ...s, views_count: viewsCount }
                    : s,
                ),
              })),
            );
          }}
          onOpenProfile={onOpenProfile}
          onOpenPost={onOpenPost}
        />
      )}
    </>
  );
}
