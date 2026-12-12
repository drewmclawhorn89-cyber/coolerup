import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkProfileCoverSafety } from "@/lib/profileCover";
import { checkCustomizationTextSafety } from "@/lib/profileCustomization";
import { safeRandomUUID } from "@/lib/browserSafe";
import { getDeviceId } from "@/lib/loop";
import { VerifiedBadge } from "@/components/VerifiedBadge";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

describe("cross-device loading & browser compatibility hardening", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("removes RegExp lookbehinds that crash iOS Safari < 16.4 and keeps word-boundary accuracy", () => {
    for (const rel of ["src/lib/profileCover.ts", "src/lib/profileCustomization.ts"]) {
      const src = read(rel);
      expect(src).not.toMatch(/\(\?<[!=]/);
    }

    // Substrings inside normal words must not trigger false positives.
    expect(checkProfileCoverSafety({ text: "detailed analysis of classwork" }, "viewer")).toEqual({
      safe: true,
    });
    expect(checkCustomizationTextSafety("Classical music enthusiast", "bio")).toEqual({
      safe: true,
    });

    // Violations at string start, after punctuation, and after spaces still trigger.
    expect(checkProfileCoverSafety({ fileName: "nude_banner.jpg" }, "viewer").safe).toBe(false);
    expect(checkProfileCoverSafety({ text: "call (555) 123-4567" }, "viewer").safe).toBe(false);
    expect(checkCustomizationTextSafety("nazi slogan", "bio").safe).toBe(false);
    expect(checkCustomizationTextSafety("my shit", "bio").safe).toBe(false);
  });

  it("generates valid RFC4122 v4 UUIDs and device IDs when crypto.randomUUID and localStorage fail", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 17 + 5) & 0xff;
        return arr;
      },
    });
    const uuid = safeRandomUUID();
    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    const firstId = getDeviceId();
    const secondId = getDeviceId();
    expect(firstId).toBeTruthy();
    expect(firstId).toBe(secondId);
  });

  it("renders VerifiedBadge cleanly without requiring an outer QueryClientProvider", () => {
    render(
      <div>
        <span>@alice</span>
        <VerifiedBadge username="alice" showPlan={false} />
      </div>,
    );
    expect(screen.getByText("@alice")).toBeInTheDocument();
  });

  it("includes 100vh and @supports fallbacks for older mobile browsers without dvh support", () => {
    const css = read("src/styles.css");
    expect(css).toContain("min-height: 100vh;");
    expect(css).toContain("min-height: 100dvh;");
    expect(css).toContain("@supports not (height: 100dvh)");
  });
});
