import { describe, expect, it } from "vitest";

import { claimAgo, formatCountdown, freeCoinStats, msUntil } from "@/lib/coins";

describe("free coin helpers", () => {
  it("formats countdowns", () => {
    expect(formatCountdown(0)).toBe("00m 00s");
    expect(formatCountdown(63_000)).toBe("01m 03s");
    expect(formatCountdown(3_723_000)).toBe("1h 02m 03s");
  });

  it("clamps negative time to zero", () => {
    expect(msUntil("2020-01-01T00:00:00Z", Date.now())).toBe(0);
  });

  it("rolls claims into today/all-time stats and top claimers", () => {
    const now = new Date("2026-05-10T12:00:00Z");
    const rows = [
      {
        id: "1",
        user_id: "a",
        username: "maya",
        claimed_at: "2026-05-10T09:00:00Z",
        venmo_clicked: true,
        coins_given: 10,
      },
      {
        id: "2",
        user_id: "a",
        username: "maya",
        claimed_at: "2026-05-09T09:00:00Z",
        venmo_clicked: true,
        coins_given: 10,
      },
      {
        id: "3",
        user_id: "b",
        username: "drew",
        claimed_at: "2026-05-10T10:00:00Z",
        venmo_clicked: true,
        coins_given: 10,
      },
    ];
    const stats = freeCoinStats(rows, now);
    expect(stats.todayCount).toBe(2);
    expect(stats.todayCoins).toBe(20);
    expect(stats.totalCount).toBe(3);
    expect(stats.topClaimers[0]).toMatchObject({ name: "maya", claims: 2, coins: 20 });
  });

  it("describes claim age", () => {
    const now = Date.parse("2026-05-10T12:00:00Z");
    expect(claimAgo("2026-05-10T11:59:40Z", now)).toBe("just now");
    expect(claimAgo("2026-05-10T11:56:00Z", now)).toBe("4m ago");
    expect(claimAgo("2026-05-10T10:00:00Z", now)).toBe("2h ago");
  });
});
