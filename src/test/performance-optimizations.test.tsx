import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock, createSignedUrlMock, createSignedUrlsMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  createSignedUrlMock: vi.fn(),
  createSignedUrlsMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: rpcMock,
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } } })),
    },
    storage: {
      from: () => ({
        createSignedUrl: createSignedUrlMock,
        createSignedUrls: createSignedUrlsMock,
      }),
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1" },
    onboarding: { birthday: "1995-05-05" },
  }),
}));

import {
  THUMBNAIL_TTL_MS,
  clearThumbnailCache,
  getCachedThumbnailSync,
  setCachedThumbnail,
} from "@/lib/thumbnailCache";
import { checkIfBanned, clearBanCacheForTest } from "@/lib/moderation";
import { clearAgeVerificationCache, fetchAgeVerification } from "@/lib/ageVerification";
import { useMatureGate } from "@/lib/matureVideos";
import { invalidateResolvedVideoUrl, prewarmVideoUrls, resolveVideoUrl } from "@/lib/loop";
import { getFirebaseApp, getFirebaseAuth, onFirebasePhoneUserChange } from "@/lib/firebase";

describe("runtime performance optimizations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearThumbnailCache();
    clearBanCacheForTest();
    clearAgeVerificationCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("parses thumbnail localStorage once and defers writes until idle", () => {
    vi.useFakeTimers();
    localStorage.setItem(
      "coolerup:thumb-cache:v1",
      JSON.stringify({
        "std:https://cdn.example.com/a.jpg": {
          url: "data:image/jpeg;base64,thumb-a",
          expiresAt: Date.now() + THUMBNAIL_TTL_MS,
        },
      }),
    );

    const getItemSpy = vi.spyOn(Storage.prototype, "getItem");
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");

    expect(getCachedThumbnailSync("https://cdn.example.com/a.jpg", "std")).toBe(
      "data:image/jpeg;base64,thumb-a",
    );
    expect(getCachedThumbnailSync("https://cdn.example.com/missing.jpg", "std")).toBeNull();
    expect(getItemSpy).toHaveBeenCalledTimes(1);

    setCachedThumbnail("https://cdn.example.com/b.jpg", "data:image/jpeg;base64,thumb-b", "std");
    expect(getCachedThumbnailSync("https://cdn.example.com/b.jpg", "std")).toBe(
      "data:image/jpeg;base64,thumb-b",
    );
    // Write is batched rather than running synchronous JSON.stringify on the hot path.
    expect(setItemSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(600);
    expect(setItemSpy).toHaveBeenCalledTimes(1);

    getItemSpy.mockRestore();
    setItemSpy.mockRestore();
  });

  it("deduplicates and caches checkIfBanned RPC calls per handle", async () => {
    rpcMock.mockResolvedValue({ data: false, error: null });

    const [a, b, c] = await Promise.all([
      checkIfBanned("@Alice"),
      checkIfBanned("alice"),
      checkIfBanned("Alice"),
    ]);

    expect(a).toBe(false);
    expect(b).toBe(false);
    expect(c).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(1);

    expect(await checkIfBanned("alice")).toBe(false);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it("deduplicates age verification RPCs and skips them for non-mature videos", async () => {
    rpcMock.mockResolvedValue({
      // 18+ content needs the ADULT approval (and an ID that shows an adult),
      // not just the 16+ account approval.
      data: [
        { status: "approved", adult_status: "approved", is_adult: true, document_type: "passport" },
      ],
      error: null,
    });

    // Non-mature video must not query my_age_verification at all.
    const { result: nonMature } = renderHook(() => useMatureGate({ is_mature: false }));
    expect(nonMature.current.allowed).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();

    // Concurrent calls for fetchAgeVerification share one RPC and populate the cache.
    const [r1, r2] = await Promise.all([fetchAgeVerification(), fetchAgeVerification()]);
    expect(r1.status).toBe("approved");
    expect(r2.status).toBe("approved");
    expect(rpcMock).toHaveBeenCalledTimes(1);

    // A 18+ mature video reads the cached verification state immediately.
    const { result: mature } = renderHook(() => useMatureGate({ is_mature: true }));
    await waitFor(() => expect(mature.current.allowed).toBe(true));
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });

  it("batch-signs upcoming videos via prewarmVideoUrls so resolveVideoUrl hits cache immediately", async () => {
    invalidateResolvedVideoUrl("storage:u1/clip1.mp4");
    invalidateResolvedVideoUrl("storage:u1/clip2.mp4");

    createSignedUrlsMock.mockResolvedValueOnce({
      data: [
        { path: "u1/clip1.mp4", signedUrl: "https://cdn.example.com/signed-1.mp4" },
        { path: "u1/clip2.mp4", signedUrl: "https://cdn.example.com/signed-2.mp4" },
      ],
      error: null,
    });

    await prewarmVideoUrls([
      "storage:u1/clip1.mp4",
      "storage:u1/clip2.mp4",
      "storage:u1/clip1.mp4",
      "https://external.example.com/direct.mp4",
    ]);

    expect(createSignedUrlsMock).toHaveBeenCalledTimes(1);
    expect(createSignedUrlsMock).toHaveBeenCalledWith(
      ["u1/clip1.mp4", "u1/clip2.mp4"],
      60 * 60 * 6,
    );

    const url1 = await resolveVideoUrl("storage:u1/clip1.mp4");
    const url2 = await resolveVideoUrl("storage:u1/clip2.mp4");
    expect(url1).toBe("https://cdn.example.com/signed-1.mp4");
    expect(url2).toBe("https://cdn.example.com/signed-2.mp4");
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("skips loading Firebase SDK on boot when no Firebase phone session is active", () => {
    const callback = vi.fn();
    const unsub = onFirebasePhoneUserChange(callback);

    expect(callback).toHaveBeenCalledWith(null);
    expect(getFirebaseApp()).toBeNull();
    expect(getFirebaseAuth()).toBeNull();
    unsub();
  });
});
