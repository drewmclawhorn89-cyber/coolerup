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
  isChristmasLiveCountdownVisible,
  isChristmasLiveOpen,
  nextChristmasLiveStart,
  nextChristmasLiveYear,
  seeYouNextChristmasLabel,
  songKindLabel,
} from "@/lib/christmasLive";

const at = (iso: string) => new Date(iso);

describe("christmasLiveWindow", () => {
  it("opens Dec 25 at 6:00 PM and closes Sun Dec 27 at 6:00 PM", () => {
    const { start, end } = christmasLiveWindow(2026);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(25);
    expect(start.getHours()).toBe(18);
    expect(start.getMinutes()).toBe(0);
    expect(end.getFullYear()).toBe(2026);
    expect(end.getMonth()).toBe(11);
    expect(end.getDate()).toBe(27);
    expect(end.getHours()).toBe(18);
    expect(end.getMinutes()).toBe(0);
  });

  it("is exactly 48 hours long", () => {
    const { start, end } = christmasLiveWindow(2026);
    expect(end.getTime() - start.getTime()).toBe(48 * 60 * 60 * 1000);
  });

  it("ends on a Sunday", () => {
    expect(christmasLiveWindow(2026).end.getDay()).toBe(0);
  });

  it("is the same date every year, so the event recurs by itself", () => {
    for (const year of [2026, 2027, 2030, 2044]) {
      const { start } = christmasLiveWindow(year);
      expect(start.getMonth()).toBe(11);
      expect(start.getDate()).toBe(25);
      expect(start.getHours()).toBe(18);
      expect(christmasLiveWindow(year).end.getDate()).toBe(27);
    }
  });
});

describe("christmasLivePhase", () => {
  it("is before on Dec 25 at 5:59:59 PM", () => {
    expect(christmasLivePhase(at("2026-12-25T17:59:59"))).toBe("before");
  });

  it("is live on Dec 25 at 6:00:00 PM", () => {
    expect(christmasLivePhase(at("2026-12-25T18:00:00"))).toBe("live");
  });

  it("is still live late on Dec 25", () => {
    expect(christmasLivePhase(at("2026-12-25T23:59:59"))).toBe("live");
  });

  it("is still live all through Dec 26", () => {
    expect(christmasLivePhase(at("2026-12-26T00:00:00"))).toBe("live");
    expect(christmasLivePhase(at("2026-12-26T12:00:00"))).toBe("live");
    expect(christmasLivePhase(at("2026-12-26T23:59:59"))).toBe("live");
  });

  it("is still live on Sunday Dec 27 until 6 PM", () => {
    expect(christmasLivePhase(at("2026-12-27T00:00:00"))).toBe("live");
    expect(christmasLivePhase(at("2026-12-27T17:59:59"))).toBe("live");
  });

  it("is after Dec 27 at 6:00 PM", () => {
    expect(christmasLivePhase(at("2026-12-27T18:00:01"))).toBe("after");
    expect(christmasLivePhase(at("2026-12-28T00:00:00"))).toBe("after");
  });

  it("is before in the middle of summer", () => {
    expect(christmasLivePhase(at("2027-07-04T12:00:00"))).toBe("before");
  });
});

describe("isChristmasLiveOpen", () => {
  it("only true inside the Dec 25 -> Dec 27 window", () => {
    expect(isChristmasLiveOpen(at("2026-12-25T17:59:59"))).toBe(false);
    expect(isChristmasLiveOpen(at("2026-12-25T18:00:00"))).toBe(true);
    expect(isChristmasLiveOpen(at("2026-12-26T12:00:00"))).toBe(true);
    expect(isChristmasLiveOpen(at("2026-12-27T17:59:59"))).toBe(true);
    expect(isChristmasLiveOpen(at("2026-12-27T18:00:01"))).toBe(false);
  });
});

describe("nextChristmasLiveYear", () => {
  it("is this year before the stage opens", () => {
    expect(nextChristmasLiveYear(at("2026-01-01T00:00:00"))).toBe(2026);
    expect(nextChristmasLiveYear(at("2026-12-25T17:59:59"))).toBe(2026);
  });

  it("rolls to 2027 the moment the stage opens", () => {
    expect(nextChristmasLiveYear(at("2026-12-25T18:00:00"))).toBe(2027);
  });

  it("is 2027 mid-event and after the event", () => {
    expect(nextChristmasLiveYear(at("2026-12-26T12:00:00"))).toBe(2027);
    expect(nextChristmasLiveYear(at("2026-12-27T18:00:01"))).toBe(2027);
  });
});

describe("nextChristmasLiveStart", () => {
  it("points at Dec 25 6:00 PM of the next year", () => {
    const next = nextChristmasLiveStart(at("2026-12-27T19:00:00"));
    expect(next.getFullYear()).toBe(2027);
    expect(next.getMonth()).toBe(11);
    expect(next.getDate()).toBe(25);
    expect(next.getHours()).toBe(18);
  });
});

describe("christmasLiveCountdown", () => {
  it("counts 1 day to Dec 25 6:00 PM from Dec 24 6:00 PM", () => {
    const left = christmasLiveCountdown(at("2026-12-24T18:00:00"));
    expect(left.days).toBe(1);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(0);
    expect(left.seconds).toBe(0);
  });

  it("counts 30 minutes from 5:30 PM on Dec 25", () => {
    const left = christmasLiveCountdown(at("2026-12-25T17:30:00"));
    expect(left.days).toBe(0);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(30);
  });

  it("is exactly zero at the moment the stage opens", () => {
    const left = christmasLiveCountdown(at("2026-12-25T18:00:00"));
    expect(left.ms).toBe(0);
    expect(left.days).toBe(0);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(0);
    expect(left.seconds).toBe(0);
  });

  it("stays at zero for the whole 48-hour window", () => {
    for (const iso of ["2026-12-25T18:00:00", "2026-12-26T12:00:00", "2026-12-27T17:59:59"]) {
      const left = christmasLiveCountdown(at(iso));
      expect(left.ms).toBe(0);
      expect(left.days).toBe(0);
    }
  });

  it("starts counting to next year after Dec 27 6 PM", () => {
    const left = christmasLiveCountdown(at("2026-12-27T18:00:01"));
    expect(left.days).toBe(362);
    expect(left.hours).toBe(23);
    expect(left.minutes).toBe(59);
  });
});

describe("isChristmasLiveCountdownVisible", () => {
  it("stays hidden after the stage and throughout the off-season", () => {
    expect(isChristmasLiveCountdownVisible(at("2026-12-28T12:00:00"))).toBe(false);
    expect(isChristmasLiveCountdownVisible(at("2027-07-04T12:00:00"))).toBe(false);
    expect(isChristmasLiveCountdownVisible(at("2027-10-31T23:59:59"))).toBe(false);
  });

  it("returns on Nov 1 and stops when the stage opens", () => {
    expect(isChristmasLiveCountdownVisible(at("2027-11-01T00:00:00"))).toBe(true);
    expect(isChristmasLiveCountdownVisible(at("2027-12-25T17:59:59"))).toBe(true);
    expect(isChristmasLiveCountdownVisible(at("2027-12-25T18:00:00"))).toBe(false);
  });
});

describe("labels", () => {
  it("prints the Dec 25 -> Dec 27 range and hours", () => {
    const label = christmasLiveDateLabel(at("2026-11-20T00:00:00"));
    expect(label).toContain("Dec 25");
    expect(label).toContain("Dec 27");
    expect(label).toContain("6:00");
  });

  it("says see you next Christmas after Dec 27 2026", () => {
    expect(seeYouNextChristmasLabel(at("2026-12-27T18:00:01"))).toBe(
      "See you next Christmas Dec 25, 2027",
    );
  });

  it("says see you next Christmas in summer 2027", () => {
    expect(seeYouNextChristmasLabel(at("2027-07-04T12:00:00"))).toBe(
      "See you next Christmas Dec 25, 2027",
    );
  });
});

describe("recurrence", () => {
  it("opens the same 48-hour window in every future year", () => {
    for (const year of [2027, 2028, 2030, 2044]) {
      const { start, end } = christmasLiveWindow(year);
      expect(start.getFullYear()).toBe(year);
      expect(start.getMonth()).toBe(11);
      expect(start.getDate()).toBe(25);
      expect(start.getHours()).toBe(18);
      expect(end.getFullYear()).toBe(year);
      expect(end.getDate()).toBe(27);
      expect(end.getHours()).toBe(18);
      expect(christmasLivePhase(new Date(year, 11, 26, 12, 0, 0))).toBe("live");
    }
  });

  it("counts down to the next year's stage, never to a past one", () => {
    for (const year of [2027, 2028, 2030]) {
      const now = new Date(year, 11, 28, 12, 0, 0); // after the stage closes
      expect(nextChristmasLiveYear(now)).toBe(year + 1);
      expect(nextChristmasLiveStart(now).getFullYear()).toBe(year + 1);
      expect(seeYouNextChristmasLabel(now)).toBe(
        `See you next Christmas Dec 25, ${year + 1}`,
      );
    }
  });

  it("is not pinned to 2026 anywhere", () => {
    // A window in 2031 must behave exactly like one in 2026.
    const { start, end } = christmasLiveWindow(2031);
    expect(end.getTime() - start.getTime()).toBe(48 * 60 * 60 * 1000);
    expect(christmasLivePhase(new Date(2031, 11, 25, 17, 59, 59))).toBe("before");
    expect(christmasLivePhase(new Date(2031, 11, 25, 18, 0, 0))).toBe("live");
    expect(christmasLivePhase(new Date(2031, 11, 27, 18, 0, 1))).toBe("after");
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
