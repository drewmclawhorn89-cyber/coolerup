import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formatCount } from "@/lib/loop";

describe("TikTok-style number formatting (formatCount)", () => {
  it("formats 999, 1.2K, 45K, 1.1M cleanly", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(-5)).toBe("0");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1000)).toBe("1K");
    expect(formatCount(1200)).toBe("1.2K");
    expect(formatCount(45000)).toBe("45K");
    expect(formatCount(1100000)).toBe("1.1M");
  });
});

describe("TikTok-style video views SQL & UI wiring", () => {
  it("adds views_count on videos and excludes creator self-views in SQL", () => {
    const sql = readFileSync(
      resolve(process.cwd(), "supabase/migrations/20261305000000_video_views_counter.sql"),
      "utf8",
    );
    expect(sql).toContain("add column if not exists views_count integer not null default 0");
    expect(sql).toContain("record_video_view");
    expect(sql).toContain("self_view");
    expect(sql).toContain("set views_count = coalesce(views_count, 0) + 1");
    expect(sql).toContain("increment_full_video_views");
    expect(sql).toContain("user_id <> auth.uid()");
  });

  it("shows formatted views without Eye or Heart icons on profile grid tiles", () => {
    const profileTsx = readFileSync(resolve(process.cwd(), "src/routes/u.$username.tsx"), "utf8");
    const gridStart = profileTsx.indexOf('<div className="grid grid-cols-3 gap-1">');
    const gridEnd = profileTsx.indexOf("</div>\n        )}", gridStart);
    const gridBlock = profileTsx.slice(gridStart, gridEnd);

    expect(gridBlock).toContain("profile-grid-views-");
    expect(gridBlock).not.toContain("<Eye");
    expect(profileTsx).not.toMatch(/from "lucide-react"[\s\S]*\bEye\b/);
    expect(gridBlock).toContain("formatCount(v.views_count ?? 0)");
    expect(gridBlock).not.toContain("<Heart");
    expect(gridBlock).not.toContain("likes_count");
  });

  it("shows formatted views without an Eye icon on For You VideoCard and skips creator self-views", () => {
    const cardTsx = readFileSync(resolve(process.cwd(), "src/components/VideoCard.tsx"), "utf8");
    expect(cardTsx).toContain('data-testid="video-card-views"');
    expect(cardTsx).not.toContain("<Eye");
    expect(cardTsx).toContain("formatCount(views)");
    expect(cardTsx).toContain("isOwnVideo");
    expect(cardTsx).toContain("recordVideoViewResult");
  });

  it("skips self-views on full videos in watch.$id.tsx", () => {
    const watchTsx = readFileSync(resolve(process.cwd(), "src/routes/watch.$id.tsx"), "utf8");
    expect(watchTsx).toContain(
      "if (auth.user?.id && video.user_id && auth.user.id === video.user_id) return;",
    );
  });
});
