import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  authUser: null as { id: string } | null,
  insertNotification: vi.fn(),
  sendNotificationPush: vi.fn(),
  getSession: vi.fn(),
  savePushSubscription: vi.fn(),
  removePushSubscription: vi.fn(),
  getPushStatus: vi.fn(),
  sendTestPush: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastMessage: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mocks.authUser,
    ready: true,
    handle: mocks.authUser ? "tester" : null,
    name: mocks.authUser ? "Tester" : null,
    avatar: null,
    isAdmin: false,
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
    },
    from: vi.fn((table: string) => {
      if (table === "notifications") {
        return {
          insert: mocks.insertNotification,
        };
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }),
      };
    }),
  },
}));

vi.mock("@/lib/push.functions", () => ({
  savePushSubscription: mocks.savePushSubscription,
  removePushSubscription: mocks.removePushSubscription,
  sendNotificationPush: mocks.sendNotificationPush,
  getPushStatus: mocks.getPushStatus,
  sendTestPush: mocks.sendTestPush,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(mocks.toastMessage, {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: mocks.toastMessage,
  }),
}));

import { notifyUser } from "@/lib/notify";
import { ensurePushSubscription, pushPrefEnabled } from "@/lib/push-client";
import { PushRegistrar } from "@/components/PushRegistrar";

const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("unlimited notifications for signed-in accounts", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.authUser = null;
    mocks.insertNotification.mockResolvedValue({ error: null });
    mocks.sendNotificationPush.mockResolvedValue({ sent: 1, configured: true });
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    mocks.savePushSubscription.mockResolvedValue({ ok: true });
  });

  it("allows notifying any user without a follow relationship or count limit", async () => {
    for (let i = 0; i < 15; i++) {
      await notifyUser({
        targetUserId: `target-${i}`,
        actorUserId: "actor-1",
        type: "like",
        text: "actor liked your video",
        videoId: `vid-${i}`,
      });
    }

    expect(mocks.insertNotification).toHaveBeenCalledTimes(15);
    expect(mocks.sendNotificationPush).toHaveBeenCalledTimes(15);
  });

  it("requires a signed-in account for push subscription and works for any signed-in user", async () => {
    const subscribe = vi.fn(async () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      toJSON: () => ({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "key-p256", auth: "key-auth" },
      }),
    }));
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: {
        permission: "granted",
        requestPermission: vi.fn(async () => "granted"),
      },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn(async () => ({
          pushManager: { getSubscription: async () => null, subscribe },
        })),
        ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe } }),
        getRegistration: vi.fn(async () => null),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    Object.defineProperty(window, "PushManager", {
      configurable: true,
      value: function PushManager() {},
    });

    // Signed-out visitor cannot subscribe for push notifications.
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    expect(await ensurePushSubscription()).toBe(false);
    expect(mocks.savePushSubscription).not.toHaveBeenCalled();

    // Signed-in Firebase phone account succeeds without hitting Supabase auth middleware.
    localStorage.setItem("coolerup:fb-phone-active", "1");
    expect(await ensurePushSubscription()).toBe(true);
    expect(mocks.savePushSubscription).not.toHaveBeenCalled();
    localStorage.removeItem("coolerup:fb-phone-active");

    // Signed-in Supabase account subscribes and persists to server with no limit.
    mocks.getSession.mockResolvedValue({ data: { session: { access_token: "jwt-123" } } });
    expect(await ensurePushSubscription()).toBe(true);
    expect(mocks.savePushSubscription).toHaveBeenCalledTimes(1);
  });

  it("defaults notifications to enabled for accounts unless explicitly turned off", () => {
    expect(pushPrefEnabled()).toBe(true);
    localStorage.setItem("settings:notifications", "false");
    expect(pushPrefEnabled()).toBe(false);
    localStorage.setItem("settings:notifications", "true");
    expect(pushPrefEnabled()).toBe(true);
  });

  it("only attaches PushRegistrar when a user is signed in", async () => {
    let swListener: ((e: MessageEvent) => void) | null = null;
    const addEventListener = vi.fn((event: string, cb: (e: MessageEvent) => void) => {
      if (event === "message") swListener = cb;
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn(async () => ({
          pushManager: { getSubscription: async () => null, subscribe: vi.fn() },
        })),
        ready: Promise.resolve({
          pushManager: { getSubscription: async () => null, subscribe: vi.fn() },
        }),
        getRegistration: vi.fn(async () => null),
        addEventListener,
        removeEventListener: vi.fn(),
      },
    });

    // Signed out: no listener registered.
    mocks.authUser = null;
    const { rerender } = render(<PushRegistrar />);
    expect(addEventListener).not.toHaveBeenCalled();

    // Signed in: listener registers and shows foreground push messages.
    mocks.authUser = { id: "user-1" };
    rerender(<PushRegistrar />);

    await waitFor(() => {
      expect(swListener).not.toBeNull();
    });

    await act(async () => {
      swListener?.({
        data: {
          type: "coolerup:push-received",
          payload: { title: "New like", body: "Someone liked your video" },
        },
      } as MessageEvent);
    });

    expect(mocks.toastMessage).toHaveBeenCalledWith("New like", {
      description: "Someone liked your video",
    });
  });

  it("enforces account sign-in in Settings while removing follow, device, and Inbox limits in source & SQL", () => {
    const migration = read("drizzle/migrations/0063_unlimited_notifications.sql");
    expect(migration).toContain("public.can_notify(_target uuid)");
    expect(migration).toContain("select _target is not null and auth.uid() is not null;");
    expect(migration).toContain("notifs insert as actor");

    const settingsSrc = read("src/routes/settings.tsx");
    expect(settingsSrc).toContain("Sign in to turn notifications on or off");
    expect(settingsSrc).not.toContain("Couldn't register this device for push. Try again.");

    const indexSrc = read("src/routes/index.tsx");
    expect(indexSrc).toContain("const INBOX_PAGE_SIZE = 50;");
    expect(indexSrc).toContain("Load more notifications");

    const pushSrc = read("src/lib/push.functions.ts");
    expect(pushSrc).not.toContain("You can only notify people you follow.");
    expect(pushSrc).not.toContain("This device is registered to another account");
  });
});
