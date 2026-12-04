import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => {
  return {
    rpcMock: vi.fn(),
    dmSelectData: [] as Array<Record<string, unknown>>,
    dmDeleteCalls: [] as Array<{ op: "eq" | "in"; col: string; val: unknown }>,
    dmDeleteError: null as { message: string } | null,
    datingDeleteCalls: [] as Array<{ col: string; val: unknown }>,
    datingDeleteError: null as { message: string } | null,
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  };
});

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => opts,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    loading: vi.fn(() => "toast-id"),
  }),
}));

vi.mock("@/integrations/supabase/client", () => {
  const dmChain = () => {
    const q: Record<string, unknown> = {};
    const next = () => q;
    q["select"] = vi.fn(next);
    q["order"] = vi.fn(async () => ({ data: mocks.dmSelectData, error: null }));
    q["delete"] = vi.fn(() => {
      const delQ: Record<string, unknown> = {};
      delQ["eq"] = vi.fn(async (col: string, val: unknown) => {
        mocks.dmDeleteCalls.push({ op: "eq", col, val });
        return { error: mocks.dmDeleteError };
      });
      delQ["in"] = vi.fn(async (col: string, val: unknown) => {
        mocks.dmDeleteCalls.push({ op: "in", col, val });
        return { error: mocks.dmDeleteError };
      });
      return delQ;
    });
    return q;
  };

  const datingChain = () => {
    const q: Record<string, unknown> = {};
    q["delete"] = vi.fn(() => {
      const delQ: Record<string, unknown> = {};
      delQ["eq"] = vi.fn((col: string, val: unknown) => {
        mocks.datingDeleteCalls.push({ col, val });
        if (mocks.datingDeleteCalls.length >= 2) {
          return Promise.resolve({ error: mocks.datingDeleteError });
        }
        return delQ;
      });
      return delQ;
    });
    return q;
  };

  const profileChain = () => {
    const q: Record<string, unknown> = {};
    const next = () => q;
    q["select"] = vi.fn(next);
    q["ilike"] = vi.fn(next);
    q["eq"] = vi.fn(next);
    q["in"] = vi.fn(async () => ({ data: [], error: null }));
    q["maybeSingle"] = vi.fn(async () => ({
      data: { id: "bob-id", handle: "bob", is_private: false, allow_messages_from_everyone: true },
      error: null,
    }));
    return q;
  };

  return {
    supabase: {
      from: vi.fn((table: string) => {
        if (table === "direct_messages") return dmChain();
        if (table === "dating_messages") return datingChain();
        if (table === "profiles") return profileChain();
        const empty: Record<string, unknown> = {};
        const next = () => empty;
        empty["select"] = vi.fn(next);
        empty["eq"] = vi.fn(next);
        empty["ilike"] = vi.fn(next);
        empty["maybeSingle"] = vi.fn(async () => ({ data: null, error: null }));
        return empty;
      }),
      rpc: mocks.rpcMock,
      channel: vi.fn(() => {
        const ch: Record<string, unknown> = {};
        ch["on"] = vi.fn(() => ch);
        ch["subscribe"] = vi.fn(() => ch);
        return ch;
      }),
      removeChannel: vi.fn(async () => "ok"),
      storage: {
        from: vi.fn(() => ({
          createSignedUrl: vi.fn(async () => ({ data: null, error: null })),
        })),
      },
    },
  };
});

vi.mock("@/lib/untypedDb", async () => {
  const { supabase } = await import("@/integrations/supabase/client");
  return { untypedDb: supabase };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    ready: true,
    user: { id: "alice-id" },
    handle: "alice",
    signIn: vi.fn(),
  }),
}));

vi.mock("@/lib/calls", () => ({
  useCall: () => ({ startCall: vi.fn() }),
}));

vi.mock("@/lib/onlineStatus", () => ({
  normalizePresenceHandle: (h: string) => h.trim().replace(/^@+/, "").toLowerCase(),
  useOnlineStatuses: () => ({}),
}));

import {
  deleteDirectConversation,
  deleteDirectMessage,
  fetchDirectMessages,
  type DirectMessage,
} from "@/lib/dmMedia";
import { deleteDatingMessage } from "@/lib/dating";
import { DmMediaActionSheet } from "@/components/DmMediaActionSheet";
import { Route as MessagesRoute } from "@/routes/messages";

function makeTextMsg(overrides: Partial<DirectMessage> = {}): DirectMessage {
  return {
    id: "msg-1",
    from_id: "alice-id",
    to_id: "bob-id",
    from_username: "alice",
    to_username: "bob",
    message: "Hello there!",
    gif_url: null,
    gif_credit: null,
    media_url: null,
    media_type: null,
    media_video_id: null,
    media_caption: null,
    media_has_external_watermark: false,
    view_once: false,
    view_once_opened_at: null,
    created_at: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("Deleting messages across DM, Inbox conversations, and Dating chat", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/messages");
    mocks.rpcMock.mockReset();
    mocks.dmSelectData = [];
    mocks.dmDeleteCalls = [];
    mocks.dmDeleteError = null;
    mocks.datingDeleteCalls = [];
    mocks.datingDeleteError = null;
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("deletes a DM via delete_dm_message RPC and filters it locally", async () => {
    mocks.rpcMock.mockResolvedValueOnce({
      data: { ok: true, mode: "deleted" },
      error: null,
    });
    mocks.dmSelectData = [
      makeTextMsg({ id: "msg-1" }),
      makeTextMsg({ id: "msg-2", message: "Stay" }),
    ];

    const res = await deleteDirectMessage("msg-1");
    expect(res).toEqual({ ok: true, mode: "deleted" });
    expect(mocks.rpcMock).toHaveBeenCalledWith("delete_dm_message", { _message_id: "msg-1" });

    const remaining = await fetchDirectMessages();
    expect(remaining.map((r) => r.id)).toEqual(["msg-2"]);
  });

  it("falls back to direct table delete when delete_dm_message RPC is missing", async () => {
    mocks.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function delete_dm_message" },
    });

    const res = await deleteDirectMessage("msg-legacy");
    expect(res).toEqual({ ok: true, mode: "deleted" });
    expect(mocks.dmDeleteCalls).toEqual([{ op: "eq", col: "id", val: "msg-legacy" }]);
  });

  it("returns error without locally hiding when delete fails with a real error", async () => {
    mocks.rpcMock.mockResolvedValueOnce({
      data: { ok: false, error: "Forbidden" },
      error: null,
    });
    mocks.dmSelectData = [makeTextMsg({ id: "msg-keep" })];

    const res = await deleteDirectMessage("msg-keep");
    expect(res).toEqual({ ok: false, error: "Forbidden" });

    const rows = await fetchDirectMessages();
    expect(rows.map((r) => r.id)).toEqual(["msg-keep"]);
  });

  it("deletes an entire DM conversation via RPC or fallback batch delete", async () => {
    mocks.rpcMock.mockResolvedValueOnce({ data: { ok: true }, error: null });
    const res1 = await deleteDirectConversation({
      otherHandle: "@Bob",
      messageIds: ["m1", "m2"],
    });
    expect(res1).toEqual({ ok: true });
    expect(mocks.rpcMock).toHaveBeenCalledWith("delete_dm_conversation", { _other_handle: "bob" });

    mocks.rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST202", message: "schema cache" },
    });
    const res2 = await deleteDirectConversation({
      otherHandle: "carol",
      messageIds: ["m3", "m4"],
    });
    expect(res2).toEqual({ ok: true });
    expect(mocks.dmDeleteCalls).toEqual([{ op: "in", col: "id", val: ["m3", "m4"] }]);
  });

  it("deletes user's own dating message", async () => {
    const okRes = await deleteDatingMessage("dating-1", "alice-id");
    expect(okRes).toEqual({ ok: true });
    expect(mocks.datingDeleteCalls).toEqual([
      { col: "id", val: "dating-1" },
      { col: "sender_id", val: "alice-id" },
    ]);

    mocks.datingDeleteCalls = [];
    mocks.datingDeleteError = { message: "RLS denied" };
    const failRes = await deleteDatingMessage("dating-2", "alice-id");
    expect(failRes).toEqual({ ok: false, error: "RLS denied" });
  });

  it("supports Copy text and Delete options on plain text DMs in DmMediaActionSheet", async () => {
    mocks.rpcMock.mockResolvedValueOnce({ data: { ok: true, mode: "deleted" }, error: null });
    const onDeleted = vi.fn();
    const onClose = vi.fn();

    render(
      <DmMediaActionSheet
        msg={makeTextMsg({ from_username: "alice", message: "Delete me please" })}
        myUserId="alice-id"
        myHandle="alice"
        recentRecipients={["bob"]}
        onClose={onClose}
        onDeleted={onDeleted}
      />,
    );

    expect(screen.getByRole("button", { name: /Copy text/i })).toBeInTheDocument();
    expect(screen.getByText("Unsends for everyone")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Delete/i }));
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith("msg-1");
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("lets users delete plain text messages and conversations directly in /messages", async () => {
    mocks.dmSelectData = [
      makeTextMsg({ id: "m-1", from_username: "alice", to_username: "bob", message: "First msg" }),
      makeTextMsg({
        id: "m-2",
        from_id: "bob-id",
        to_id: "alice-id",
        from_username: "bob",
        to_username: "alice",
        message: "Second msg",
      }),
    ];
    mocks.rpcMock.mockResolvedValue({ data: { ok: true, mode: "deleted" }, error: null });

    const MessagesComp = (MessagesRoute as unknown as { component: () => ReactNode }).component;
    render(<MessagesComp />);

    // Inbox displays @bob with conversation delete trigger
    const inboxItem = await screen.findByText("@bob");
    expect(inboxItem).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Delete conversation with @bob/i }));
    expect(screen.getByRole("button", { name: /^Delete$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    // Open thread with @bob
    fireEvent.click(inboxItem);
    await screen.findByText("First msg");
    expect(screen.getByText("Second msg")).toBeInTheDocument();

    // Right-click a plain text message opens action sheet with Delete & Copy text
    fireEvent.contextMenu(screen.getByText("First msg"));
    expect(screen.getByText("Message options")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy text/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Close options/i }));

    // Quick-delete icon removes the first text message
    const deleteButtons = screen.getAllByRole("button", { name: "Delete message" });
    expect(deleteButtons.length).toBe(2);
    fireEvent.click(deleteButtons[0]!);

    await waitFor(() => {
      expect(screen.queryByText("First msg")).not.toBeInTheDocument();
    });
    expect(mocks.rpcMock).toHaveBeenCalledWith("delete_dm_message", { _message_id: "m-1" });
    expect(screen.getByText("Second msg")).toBeInTheDocument();
  });
});
