import { describe, expect, it } from "vitest";

import {
  CHRISTMAS_LIVE_TITLE,
  MAX_STAGE_PERFORMERS,
  SONG_KINDS,
  STAGE_SINGING_RULES,
  christmasLiveCountdown,
  christmasLiveDateLabel,
  christmasLivePhase,
  christmasLiveWindow,
  isChristmasLiveOpen,
  nextChristmasLiveStart,
  nextChristmasLiveYear,
  seeYouNextChristmasLabel,
  songKindLabel,
} from "@/lib/christmasLive";

const at = (iso: string) => new Date(iso);

describe("christmasLiveWindow", () => {
  it("opens Dec 25 at 12:00 PM and closes at 11:59 PM", () => {
    const { start, end } = christmasLiveWindow(2026);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(25);
    expect(start.getHours()).toBe(12);
    expect(start.getMinutes()).toBe(0);
    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
  });

  it("is the same date every year, so the event recurs by itself", () => {
    for (const year of [2026, 2027, 2030, 2044]) {
      const { start } = christmasLiveWindow(year);
      expect(start.getMonth()).toBe(11);
      expect(start.getDate()).toBe(25);
      expect(start.getHours()).toBe(12);
    }
  });
});

describe("christmasLivePhase", () => {
  it("is before on Dec 25 at 11:59:59 AM", () => {
    expect(christmasLivePhase(at("2026-12-25T11:59:59"))).toBe("before");
  });

  it("is live on Dec 25 at 12:00:00 PM", () => {
    expect(christmasLivePhase(at("2026-12-25T12:00:00"))).toBe("live");
  });

  it("is still live at 11:59:59 PM", () => {
    expect(christmasLivePhase(at("2026-12-25T23:59:59"))).toBe("live");
  });

  it("is after on Dec 26", () => {
    expect(christmasLivePhase(at("2026-12-26T00:00:00"))).toBe("after");
  });

  it("is before in the middle of summer", () => {
    expect(christmasLivePhase(at("2027-07-04T12:00:00"))).toBe("before");
  });
});

describe("isChristmasLiveOpen", () => {
  it("only true inside the Dec 25 window", () => {
    expect(isChristmasLiveOpen(at("2026-12-25T11:59:59"))).toBe(false);
    expect(isChristmasLiveOpen(at("2026-12-25T12:00:00"))).toBe(true);
    expect(isChristmasLiveOpen(at("2026-12-25T23:59:59"))).toBe(true);
    expect(isChristmasLiveOpen(at("2026-12-26T00:00:01"))).toBe(false);
  });
});

describe("nextChristmasLiveYear", () => {
  it("is this year before the stage opens", () => {
    expect(nextChristmasLiveYear(at("2026-01-01T00:00:00"))).toBe(2026);
    expect(nextChristmasLiveYear(at("2026-12-25T11:59:59"))).toBe(2026);
  });

  it("rolls to 2027 the moment the stage opens", () => {
    expect(nextChristmasLiveYear(at("2026-12-25T12:00:00"))).toBe(2027);
  });

  it("is 2027 on Dec 26 2026", () => {
    expect(nextChristmasLiveYear(at("2026-12-26T12:00:00"))).toBe(2027);
  });
});

describe("nextChristmasLiveStart", () => {
  it("points at Dec 25 12:00 PM of the next year", () => {
    const next = nextChristmasLiveStart(at("2026-12-26T09:00:00"));
    expect(next.getFullYear()).toBe(2027);
    expect(next.getMonth()).toBe(11);
    expect(next.getDate()).toBe(25);
    expect(next.getHours()).toBe(12);
  });
});

describe("christmasLiveCountdown", () => {
  it("counts 1 day to Dec 25 12:00 PM from Dec 24 12:00 PM", () => {
    const left = christmasLiveCountdown(at("2026-12-24T12:00:00"));
    expect(left.days).toBe(1);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(0);
    expect(left.seconds).toBe(0);
  });

  it("counts 30 minutes from 11:30 AM on Dec 25", () => {
    const left = christmasLiveCountdown(at("2026-12-25T11:30:00"));
    expect(left.days).toBe(0);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(30);
  });

  it("is exactly zero at the moment the stage opens", () => {
    const left = christmasLiveCountdown(at("2026-12-25T12:00:00"));
    expect(left.ms).toBe(0);
    expect(left.days).toBe(0);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(0);
    expect(left.seconds).toBe(0);
  });

  it("stays at zero for the whole Dec 25 window", () => {
    const left = christmasLiveCountdown(at("2026-12-25T18:00:00"));
    expect(left.ms).toBe(0);
    expect(left.days).toBe(0);
  });

  it("starts counting to next year on Dec 26", () => {
    const left = christmasLiveCountdown(at("2026-12-26T12:00:00"));
    expect(left.days).toBe(364);
    expect(left.hours).toBe(0);
  });
});

describe("labels", () => {
  it("prints the Dec 25 date and hours", () => {
    const label = christmasLiveDateLabel(at("2026-11-20T00:00:00"));
    expect(label).toContain("Dec 25");
    expect(label).toContain("12:00");
    expect(label).toContain("11:59");
  });

  it("says see you next Christmas on Dec 26 2026", () => {
    expect(seeYouNextChristmasLabel(at("2026-12-26T12:00:00"))).toBe(
      "See you next Christmas Dec 25, 2027",
    );
  });

  it("says see you next Christmas in summer 2027", () => {
    expect(seeYouNextChristmasLabel(at("2027-07-04T12:00:00"))).toBe(
      "See you next Christmas Dec 25, 2027",
    );
  });
});

describe("event constants", () => {
  it("is one titled event with a ten singer cap", () => {
    expect(CHRISTMAS_LIVE_TITLE).toBe("Coolerup Christmas Live");
    expect(MAX_STAGE_PERFORMERS).toBe(10);
  });

  it("offers only original, live cover, or public domain songs", () => {
    expect(SONG_KINDS.map((k) => k.id)).toEqual(["original", "cover", "public_domain"]);
    expect(songKindLabel("cover")).toBe("Cover, sung live");
    expect(songKindLabel("nonsense")).toBe("Original song");
  });

  it("bans lip-syncing and famous recordings in the rules", () => {
    const rules = STAGE_SINGING_RULES.join(" ").toLowerCase();
    expect(rules).toContain("lip-sync");
    expect(rules).toContain("famous artist");
    expect(rules).toContain("own voice");
  });
});
