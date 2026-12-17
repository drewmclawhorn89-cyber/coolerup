import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, verify } = vi.hoisted(() => ({ send: vi.fn(), verify: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { signInWithOtp: send, verifyOtp: verify } },
}));
import { sendPhoneCode, confirmPhoneCode } from "@/lib/phoneAuth";

describe("phone Cloud session", () => {
  beforeEach(() => vi.clearAllMocks());
  it("sends the normalized phone to the shared account service", async () => {
    send.mockResolvedValue({ error: null });
    expect(await sendPhoneCode("+15551234567")).toEqual({ confirmation: { phone: "+15551234567" } });
    expect(send).toHaveBeenCalledWith({ phone: "+15551234567" });
  });
  it("requires a real account session after verification", async () => {
    verify.mockResolvedValue({ data: { user: { id: "account" }, session: null }, error: null });
    expect((await confirmPhoneCode({ phone: "+15551234567" }, "123456")).user).toBeNull();
    verify.mockResolvedValue({ data: { user: { id: "account" }, session: { access_token: "test" } }, error: null });
    expect((await confirmPhoneCode({ phone: "+15551234567" }, "123456")).user?.id).toBe("account");
    expect(verify).toHaveBeenCalledWith({ phone: "+15551234567", token: "123456", type: "sms" });
  });
  it("returns network errors without leaving verification pending", async () => {
    send.mockRejectedValue(new Error("offline"));
    expect((await sendPhoneCode("+15551234567")).error?.message).toContain("Please try again");
  });
});