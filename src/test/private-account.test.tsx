import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

type ProfileRow = {
  id: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  is_private: boolean;
  allow_messages_from_everyone: boolean;
};

type FollowRow = {
  id: string;
  follower_id: string;
  follower_username: string;
  following_username: string;
  created_at: string;
};

type FollowRequestRow = {
  id: string;
  requester_id: string;
  requester_username: string;
  target_id: string;
  target_username: string;
  status: "pending" | "approved" | "declined";
  created_at: string;
  updated_at: string;
};

type NotificationRow = {
  id: string;
  target_user_id: string;
  actor_user_id: string;
  type: string;
  text: string;
  read: boolean;
  url: string;
  created_at: string;
};

type VideoRow = {
  id: string;
  user_id: string;
  username: string;
  caption: string;
  video_url: string;
  hidden?: boolean;
};

const db = vi.hoisted(() => ({
  currentUserId: "alice-id" as string | null,
  profiles: [] as ProfileRow[],
  follows: [] as FollowRow[],
  follow_requests: [] as FollowRequestRow[],
  notifications: [] as NotificationRow[],
  videos: [] as VideoRow[],
  comments: [] as Array<{
    id: string;
    video_id: string;
    username: string;
    body: string;
    created_at: string;
    gif_url: string | null;
    gif_credit: string | null;
    parent_id: string | null;
  }>,
  direct_messages: [] as Array<Record<string, unknown>>,
}));

function resetDb() {
  db.currentUserId = "alice-id";
  db.profiles = [
    {
      id: "alice-id",
      handle: "alice",
      display_name: "Alice",
      avatar_url: null,
      is_private: false,
      allow_messages_from_everyone: false,
    },
    {
      id: "bob-id",
      handle: "bob",
      display_name: "Bob",
      avatar_url: null,
      is_private: false,
      allow_messages_from_everyone: false,
    },
    {
      id: "carol-id",
      handle: "carol",
      display_name: "Carol",
      avatar_url: null,
      is_private: false,
      allow_messages_from_everyone: false,
    },
  ];
  db.follows = [];
  db.follow_requests = [];
  db.notifications = [];
  db.videos = [
    {
      id: "vid-alice",
      user_id: "alice-id",
      username: "alice",
      caption: "Alice private video",
      video_url: "https://cdn.example.com/alice.mp4",
    },
    {
      id: "vid-carol",
      user_id: "carol-id",
      username: "carol",
      caption: "Carol public video",
      video_url: "https://cdn.example.com/carol.mp4",
    },
  ];
  db.comments = [
    {
      id: "c-on-alice",
      video_id: "vid-alice",
      username: "alice",
      body: "Private clip comment",
      created_at: "2026-01-01T00:00:00Z",
      gif_url: null,
      gif_credit: null,
      parent_id: null,
    },
    {
      id: "c-by-alice-on-carol",
      video_id: "vid-carol",
      username: "alice",
      body: "Private user commenting on public clip",
      created_at: "2026-01-01T00:00:00Z",
      gif_url: null,
      gif_credit: null,
      parent_id: null,
    },
  ];
  db.direct_messages = [];
}

function makeQuery(table: string) {
  let op: "select" | "update" | "delete" | "insert" | "upsert" = "select";
  let payload: Record<string, unknown> | Record<string, unknown>[] | null = null;
  const filters: Array<(r: Record<string, unknown>) => boolean> = [];

  const rowsForTable = (): Record<string, unknown>[] => {
    if (table === "profiles") return db.profiles as unknown as Record<string, unknown>[];
    if (table === "follows") return db.follows as unknown as Record<string, unknown>[];
    if (table === "follow_requests")
      return db.follow_requests as unknown as Record<string, unknown>[];
    if (table === "notifications") return db.notifications as unknown as Record<string, unknown>[];
    if (table === "videos") return db.videos as unknown as Record<string, unknown>[];
    if (table === "comments") return db.comments as unknown as Record<string, unknown>[];
    if (table === "direct_messages") return db.direct_messages;
    return [];
  };

  const execute = async () => {
    const list = rowsForTable();
    if (op === "select") {
      const matched = list.filter((row) => filters.every((fn) => fn(row)));
      return { data: matched.map((r) => ({ ...r })), error: null };
    }
    if (op === "update" && payload && !Array.isArray(payload)) {
      const patch = payload;
      const updated: Record<string, unknown>[] = [];
      for (const row of list) {
        if (filters.every((fn) => fn(row))) {
          Object.assign(row, patch);
          updated.push({ ...row });
        }
      }
      return { data: updated, error: null };
    }
    if (op === "delete") {
      for (let i = list.length - 1; i >= 0; i--) {
        if (filters.every((fn) => fn(list[i]!))) {
          list.splice(i, 1);
        }
      }
      return { data: [], error: null };
    }
    if (op === "insert" && payload) {
      const incoming = Array.isArray(payload) ? payload : [payload];
      const inserted: Record<string, unknown>[] = [];
      for (const item of incoming) {
        if (
          table === "follows" &&
          db.follows.some(
            (f) =>
              f.follower_id === item["follower_id"] &&
              f.following_username.toLowerCase() ===
                String(item["following_username"]).toLowerCase(),
          )
        ) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const row = {
          id: `${table}-${list.length + 1}`,
          created_at: new Date().toISOString(),
          ...item,
        };
        list.push(row);
        inserted.push({ ...row });
      }
      return { data: inserted, error: null };
    }
    if (op === "upsert" && payload && !Array.isArray(payload)) {
      const up: Record<string, unknown> = payload;
      if (table === "follow_requests") {
        const existing = db.follow_requests.find(
          (r) => r.requester_id === up["requester_id"] && r.target_id === up["target_id"],
        );
        if (existing) {
          Object.assign(existing, payload);
          return { data: [{ ...existing }], error: null };
        }
      }
      const row = {
        id: `${table}-${list.length + 1}`,
        created_at: new Date().toISOString(),
        ...payload,
      };
      list.push(row);
      return { data: [{ ...row }], error: null };
    }
    return { data: [], error: null };
  };

  const api: Record<string, unknown> = {
    select: () => api,
    update: (vals: Record<string, unknown>) => {
      op = "update";
      payload = vals;
      return api;
    },
    delete: () => {
      op = "delete";
      return api;
    },
    insert: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
      op = "insert";
      payload = vals;
      return api;
    },
    upsert: (vals: Record<string, unknown>) => {
      op = "upsert";
      payload = vals;
      return api;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return api;
    },
    ilike: (col: string, val: string) => {
      filters.push((r) => String(r[col] ?? "").toLowerCase() === val.toLowerCase());
      return api;
    },
    in: (col: string, vals: unknown[]) => {
      const lowered = vals.map((v) => String(v).toLowerCase());
      filters.push((r) => lowered.includes(String(r[col] ?? "").toLowerCase()));
      return api;
    },
    or: (expr: string) => {
      const branches = [...expr.matchAll(/and\(([^)]+)\)/g)].map((m) =>
        m[1]!.split(",").map((part) => {
          const [col, , val] = part.split(".");
          return { col: col!.trim(), val: val!.trim() };
        }),
      );
      filters.push((r) =>
        branches.some((conds) =>
          conds.every(({ col, val }) => String(r[col] ?? "").toLowerCase() === val.toLowerCase()),
        ),
      );
      return api;
    },
    order: () => api,
    limit: () => api,
    range: async () => execute(),
    maybeSingle: async () => {
      const res = await execute();
      const rows = (res.data ?? []) as Record<string, unknown>[];
      return { data: rows[0] ?? null, error: res.error };
    },
    single: async () => {
      const res = await execute();
      const rows = (res.data ?? []) as Record<string, unknown>[];
      return { data: rows[0] ?? null, error: res.error };
    },
    then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      execute().then(onFulfilled, onRejected),
  };
  return api;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn((table: string) => makeQuery(table)),
    rpc: vi.fn(async () => ({ data: null, error: { code: "42883", message: "missing rpc" } })),
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: db.currentUserId ? { id: db.currentUserId, user_metadata: {} } : null },
      })),
      updateUser: vi.fn(async () => ({ data: {}, error: null })),
    },
  },
}));

vi.mock("@/lib/untypedDb", () => ({
  untypedDb: {
    from: vi.fn((table: string) => makeQuery(table)),
    rpc: vi.fn(async () => ({ data: null, error: { code: "42883", message: "missing rpc" } })),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => {
    const me = db.profiles.find((p) => p.id === db.currentUserId) ?? null;
    return {
      ready: true,
      user: me ? { id: me.id } : null,
      handle: me?.handle ?? null,
      avatar: me?.avatar_url ?? null,
      signIn: vi.fn(),
    };
  },
}));

vi.mock("@/components/EditProfileDialog", () => ({
  resolveAvatarUrl: vi.fn(async (url: string | null) => url),
}));

vi.mock("@/lib/push.functions", () => ({
  sendNotificationPush: vi.fn(async () => undefined),
}));

import {
  cancelFollowRequest,
  canViewAccountContent,
  fetchPendingFollowRequests,
  fetchPrivateAccount,
  filterVideosForPrivacy,
  getFollowRelation,
  isVideoOwnerPrivateAndLocked,
  removeFollower,
  requestOrFollowUser,
  respondToFollowRequest,
  setPrivateAccount,
} from "@/lib/privateAccount";
import { checkDmConversationPermission, sendDirectMessage } from "@/lib/dmMedia";
import { InboxNotificationCard } from "@/components/InboxNotificationCard";
import { Comments } from "@/components/Comments";

describe("Private Account end-to-end", () => {
  beforeEach(() => {
    localStorage.clear();
    resetDb();
  });

  afterEach(() => {
    cleanup();
  });

  it("defaults to Public (false), persists Private Account ON to profile, and auto-approves requests when switched back to Public", async () => {
    expect(await fetchPrivateAccount("alice-id")).toBe(false);

    const onRes = await setPrivateAccount("alice-id", true, "alice");
    expect(onRes.ok).toBe(true);
    expect(await fetchPrivateAccount("alice-id")).toBe(true);
    expect(db.profiles.find((p) => p.id === "alice-id")?.is_private).toBe(true);

    // Bob requests to follow while Alice is private
    const reqRes = await requestOrFollowUser({
      followerId: "bob-id",
      followerUsername: "bob",
      followingUsername: "alice",
    });
    expect(reqRes).toEqual({ ok: true, status: "requested" });
    expect(await getFollowRelation("bob-id", "alice")).toBe("requested");
    expect(await fetchPendingFollowRequests("alice-id")).toHaveLength(1);

    // Switching Private OFF -> Public auto-approves pending follow requests
    const offRes = await setPrivateAccount("alice-id", false, "alice");
    expect(offRes.ok).toBe(true);
    expect(await fetchPrivateAccount("alice-id")).toBe(false);
    expect(await fetchPendingFollowRequests("alice-id")).toHaveLength(0);
    expect(await getFollowRelation("bob-id", "alice")).toBe("following");
  });

  it("enforces follow-request, silent decline, approve unlock, existing-follower retention, and manual follower removal", async () => {
    // Carol followed Alice BEFORE Alice went private
    db.follows.push({
      id: "f-carol",
      follower_id: "carol-id",
      follower_username: "carol",
      following_username: "alice",
      created_at: new Date().toISOString(),
    });

    await setPrivateAccount("alice-id", true, "alice");

    // Existing follower Carol stays following and keeps access
    expect(await getFollowRelation("carol-id", "alice")).toBe("following");
    expect(canViewAccountContent({ isPrivate: true, isOwn: false, isFollowing: true })).toBe(true);

    // Non-follower Bob is blocked from viewing content
    expect(canViewAccountContent({ isPrivate: true, isOwn: false, isFollowing: false })).toBe(
      false,
    );

    // Bob taps Follow -> sends request & Inbox notification "@bob wants to follow you"
    const res1 = await requestOrFollowUser({
      followerId: "bob-id",
      followerUsername: "bob",
      followingUsername: "alice",
    });
    expect(res1.status).toBe("requested");
    expect(
      db.notifications.some(
        (n) =>
          n.target_user_id === "alice-id" &&
          n.type === "follow_request" &&
          n.text === "@bob wants to follow you",
      ),
    ).toBe(true);

    // Bob can cancel the pending request cleanly
    await cancelFollowRequest("bob-id", "alice");
    expect(await getFollowRelation("bob-id", "alice")).toBe("none");

    // Bob requests again; Alice declines silently -> ZERO notification sent back to Bob
    await requestOrFollowUser({
      followerId: "bob-id",
      followerUsername: "bob",
      followingUsername: "alice",
    });
    const pendingBeforeDecline = await fetchPendingFollowRequests("alice-id");
    expect(pendingBeforeDecline).toHaveLength(1);

    const notifCountBeforeDecline = db.notifications.length;
    await respondToFollowRequest(pendingBeforeDecline[0]!.id, false);
    expect(await getFollowRelation("bob-id", "alice")).toBe("none");
    expect(db.notifications.filter((n) => n.target_user_id === "bob-id")).toHaveLength(0);
    expect(db.notifications.length).toBe(notifCountBeforeDecline);

    // Bob requests again; Alice approves -> Bob is now in follows & can see videos
    await requestOrFollowUser({
      followerId: "bob-id",
      followerUsername: "bob",
      followingUsername: "alice",
    });
    const pendingBeforeApprove = await fetchPendingFollowRequests("alice-id");
    await respondToFollowRequest(pendingBeforeApprove[0]!.id, true);
    expect(await getFollowRelation("bob-id", "alice")).toBe("following");

    // Alice manually removes Carol from Followers
    const rmRes = await removeFollower({ ownerHandle: "alice", followerUsername: "carol" });
    expect(rmRes.ok).toBe(true);
    expect(await getFollowRelation("carol-id", "alice")).toBe("none");
  });

  it("hides private user videos from feeds/search while keeping followed & public videos, and hides comments on private videos without hiding private user's comments on public videos", async () => {
    await setPrivateAccount("alice-id", true, "alice");

    // Switch signed-in viewer to Bob (non-follower)
    db.currentUserId = "bob-id";
    const visibleToStranger = await filterVideosForPrivacy(db.videos);
    expect(visibleToStranger.map((v) => v.id)).toEqual(["vid-carol"]);

    // Comments ON Alice's private video are hidden from Bob
    expect(await isVideoOwnerPrivateAndLocked("vid-alice", "bob-id", "videos")).toBe(true);

    // Comments BY Alice ON Carol's public video remain visible to Bob
    expect(await isVideoOwnerPrivateAndLocked("vid-carol", "bob-id", "videos")).toBe(false);

    // Verify Comments sheet displays the locked private notice for Bob on Alice's video
    render(<Comments videoId="vid-alice" onClose={vi.fn()} onAdded={vi.fn()} />);
    expect(await screen.findByText("This account is private")).toBeInTheDocument();
    expect(screen.getByText("Follow to see their videos and comments")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Add a comment…")).not.toBeInTheDocument();
    cleanup();

    // Once Bob becomes an approved follower, Alice's videos and comments unlock
    db.follows.push({
      id: "f-bob",
      follower_id: "bob-id",
      follower_username: "bob",
      following_username: "alice",
      created_at: new Date().toISOString(),
    });
    const visibleToFollower = await filterVideosForPrivacy(db.videos);
    expect(visibleToFollower.map((v) => v.id)).toEqual(["vid-alice", "vid-carol"]);
    expect(await isVideoOwnerPrivateAndLocked("vid-alice", "bob-id", "videos")).toBe(false);
  });

  it("renders inline Approve and Decline buttons on follow_request notifications in Inbox", () => {
    const onRespond = vi.fn();
    const pendingReq = {
      id: "req-1",
      requester_id: "bob-id",
      requester_username: "bob",
      target_id: "alice-id",
      target_username: "alice",
      status: "pending" as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      display_name: "Bob",
      avatar_url: null,
    };

    render(
      <InboxNotificationCard
        notification={{
          id: "notif-1",
          text: "@bob wants to follow you",
          created_at: new Date().toISOString(),
          read: false,
          type: "follow_request",
          video_id: null,
          actor_user_id: "bob-id",
          target_user_id: "alice-id",
        }}
        actor={{ id: "bob-id", handle: "bob", display_name: "Bob", avatar_url: null }}
        onSelect={vi.fn()}
        pendingRequest={pendingReq}
        onRespondFollowRequest={onRespond}
      />,
    );

    expect(screen.getByText("@bob wants to follow you")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(onRespond).toHaveBeenNthCalledWith(1, pendingReq, true);
    expect(onRespond).toHaveBeenNthCalledWith(2, pendingReq, false);
  });

  it("blocks DMs to a private account from non-followers unless Allow everyone to DM is ON", async () => {
    const alice = db.profiles.find((p) => p.id === "alice-id")!;
    alice.is_private = true;
    alice.allow_messages_from_everyone = false;

    const blockedPerm = await checkDmConversationPermission({
      myUserId: "bob-id",
      targetHandle: "alice",
    });
    expect(blockedPerm.allowed).toBe(false);
    expect(blockedPerm.reason).toContain("Private Account");

    const blockedSend = await sendDirectMessage({
      fromId: "bob-id",
      fromUsername: "bob",
      toUsername: "alice",
      message: "Hello?",
    });
    expect(blockedSend.ok).toBe(false);
    expect(db.direct_messages).toHaveLength(0);

    // Turning on "Allow everyone to DM" lets non-followers DM Alice
    alice.allow_messages_from_everyone = true;
    const allowedBySetting = await checkDmConversationPermission({
      myUserId: "bob-id",
      targetHandle: "alice",
    });
    expect(allowedBySetting.allowed).toBe(true);

    // Turning it back OFF, approved follower CAN still DM Alice
    alice.allow_messages_from_everyone = false;
    db.follows.push({
      id: "f-bob-dm",
      follower_id: "bob-id",
      follower_username: "bob",
      following_username: "alice",
      created_at: new Date().toISOString(),
    });
    const allowedFollower = await checkDmConversationPermission({
      myUserId: "bob-id",
      targetHandle: "alice",
    });
    expect(allowedFollower.allowed).toBe(true);
  });
});
