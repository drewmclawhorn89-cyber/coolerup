import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
import { requireOfflineEntitlement } from "@/lib/offlineEntitlement";

describe("server-returned video allowances", () => {
  beforeEach(() => vi.clearAllMocks());
  it("uses unlimited VIP allowance without falling back to 50", async () => {
    mocks.rpc.mockResolvedValue({ data: { video: true, video_limit: 2147483647 }, error: null });
    expect(await requireOfflineEntitlement("video")).toBe(Infinity);
  });
  it.each([20, 50])("keeps the finite %i video allowance", async (limit) => {
    mocks.rpc.mockResolvedValue({ data: { video: true, video_limit: limit }, error: null });
    expect(await requireOfflineEntitlement("video")).toBe(limit);
  });
  it("does not grant free accounts unlimited video access", async () => {
    mocks.rpc.mockResolvedValue({ data: { video: false, video_limit: 2147483647 }, error: null });
    await expect(requireOfflineEntitlement("video")).rejects.toThrow();
  });
  it("refuses malformed allowances instead of silently granting 50", async () => {
    mocks.rpc.mockResolvedValue({ data: { video: true }, error: null });
    await expect(requireOfflineEntitlement("video")).rejects.toThrow();
  });
});