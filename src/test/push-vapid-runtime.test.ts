import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPushPublicKey: vi.fn(),
}));

vi.mock("@/lib/push.functions", () => ({
  savePushSubscription: vi.fn(async () => ({ ok: true })),
  removePushSubscription: vi.fn(async () => ({ ok: true })),
  sendTestPush: vi.fn(async () => ({ sent: 1, configured: true })),
  getPushStatus: vi.fn(async () => ({ configured: true, devices: 1, source: "database" })),
  getPushPublicKey: mocks.getPushPublicKey,
}));

const VALID_KEY =
  "BOSvhvcmSiVsri7pdQQ3j14Me-e0LC1_YfL7qSQPfKDKP5yvSeQeKSM2eI5yL3vp-n5Ov-tVqoaECFwquNI1Snk";

beforeEach(() => {
  vi.resetModules();
  mocks.getPushPublicKey.mockReset();
});

describe("VAPID public key resolution", () => {
  it("falls back to the server key when the build has no VITE_VAPID_PUBLIC_KEY", async () => {
    mocks.getPushPublicKey.mockResolvedValue({ publicKey: VALID_KEY });
    const client = await import("@/lib/push-client");
    expect(client.pushConfigured()).toBe(false);
    await expect(client.pushConfiguredAsync()).resolves.toBe(true);
    expect(mocks.getPushPublicKey).toHaveBeenCalledTimes(1);
  });

  it("reports unconfigured when neither the build nor the server has a key", async () => {
    mocks.getPushPublicKey.mockResolvedValue({ publicKey: null });
    const client = await import("@/lib/push-client");
    await expect(client.pushConfiguredAsync()).resolves.toBe(false);
    await expect(client.resolveVapidPublicKey()).resolves.toBeNull();
  });

  it("caches the server key instead of refetching it", async () => {
    mocks.getPushPublicKey.mockResolvedValue({ publicKey: VALID_KEY });
    const client = await import("@/lib/push-client");
    await client.resolveVapidPublicKey();
    await client.resolveVapidPublicKey();
    expect(mocks.getPushPublicKey).toHaveBeenCalledTimes(1);
  });

  it("degrades quietly if the server call fails", async () => {
    mocks.getPushPublicKey.mockRejectedValue(new Error("offline"));
    const client = await import("@/lib/push-client");
    await expect(client.pushConfiguredAsync()).resolves.toBe(false);
  });
});
