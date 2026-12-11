import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  caller: vi.fn(), plan: vi.fn(), stream: vi.fn(), from: vi.fn(),
  since: vi.fn(), insert: vi.fn(), used: 0, countError: null as null | { message: string }, idApproved: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => options }));
vi.mock("@/lib/tiktokLinkAuth.server", () => ({
  callerFromRequest: mocks.caller,
  jsonError: (error: string, status = 400) => Response.json({ error }, { status }),
}));
vi.mock("@/lib/idApproval.server", () => ({
  isIdApproved: mocks.idApproved,
  ID_APPROVAL_REQUIRED_MESSAGE: "Your ID must be approved before you can use Coolerup.",
}));
vi.mock("@/lib/appEntitlements.server", () => ({ callerPlanId: mocks.plan }));
vi.mock("@lovable.dev/ai-gateway", () => ({ GatewayError: class extends Error {}, streamResponse: mocks.stream }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));

import { Route } from "@/routes/api/ai/chat";

// The mock router exposes the raw handler to exercise the real quota and save flow.
const route = Route as unknown as { server: { handlers: { POST: (input: { request: Request }) => Promise<Response> } } };
const send = () => route.server.handlers.POST({ request: new Request("http://localhost/api/ai/chat", {
  method: "POST", body: JSON.stringify({ threadId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", text: "Hello" }),
}) });

describe("AI chat server quota enforcement", () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T22:26:00Z"));
    mocks.used = 0;
    mocks.countError = null;
    mocks.caller.mockResolvedValue({ userId: "test-account" });
    mocks.idApproved.mockResolvedValue(true);
    mocks.stream.mockImplementation(async () => (async function* () {
      yield { type: "response.output_text.delta", delta: "Hello back" };
    })());
    mocks.insert.mockResolvedValue({ error: null });
    mocks.since.mockImplementation(async () => ({ count: mocks.used, error: mocks.countError }));
    mocks.from.mockImplementation(() => {
      const query = {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: "thread", title: "Existing chat" } }),
        gte: mocks.since, insert: mocks.insert, update: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [] }),
      };
      return query;
    });
  });

  it.each([["plus", 100], ["pro", 200], ["vip", 300]] as const)("blocks %s at %i messages accumulated this month", async (plan, limit) => {
    mocks.plan.mockResolvedValue(plan);
    mocks.used = limit;
    expect((await send()).status).toBe(429);
    expect(mocks.since).toHaveBeenCalledWith("created_at", "2026-12-01T00:00:00.000Z");
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it.each([["plus", 99], ["pro", 199], ["vip", 299]] as const)("saves the last allowed %s message and streams the reply", async (plan, used) => {
    mocks.plan.mockResolvedValue(plan);
    mocks.used = used;
    const response = await send();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("Hello back");
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "test-account", role: "user", content: "Hello" }));
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "test-account", role: "assistant", content: "Hello back" }));
  });

  it("free users remain limited to 20 today", async () => {
    mocks.plan.mockResolvedValue(null);
    mocks.used = 20;
    expect((await send()).status).toBe(429);
    expect(mocks.since).toHaveBeenCalledWith("created_at", "2026-12-08T00:00:00.000Z");
  });

  it("does not bypass limits if the usage count fails", async () => {
    mocks.plan.mockResolvedValue("plus");
    mocks.countError = { message: "Unavailable" };
    expect((await send()).status).toBe(503);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("refuses an account whose ID has not been approved, before any AI call", async () => {
    mocks.idApproved.mockResolvedValue(false);
    const response = await send();
    expect(response.status).toBe(403);
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
