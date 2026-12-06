import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import {
  CHRISTMAS_LIVE_TEST_CLOCK_KEY,
  CHRISTMAS_LIVE_TEST_PRESETS,
  activeChristmasLiveTestPreset,
  christmasLivePhase,
  christmasLiveTestPresetIso,
  christmasLiveTestStateLabel,
  setChristmasLiveTestClock,
  type ChristmasLiveTestPresetId,
} from "@/lib/christmasLive";
import { isChristmasTestOwner } from "@/lib/christmas-test";
import { ChristmasLiveTestCard } from "@/components/MoreSettings";

/**
 * The owner-only live event test mode.
 *
 * The point of these tests is that every preset lands in the state it claims
 * to, that the pin is the only thing that moves the clock, and that the card
 * only ever appears for @drewmclawhorn3.
 */

const REFERENCE = new Date(2026, 6, 4, 12, 0, 0, 0); // July 4 2026, off-season

function pinnedAt(id: ChristmasLiveTestPresetId): Date {
  return new Date(christmasLiveTestPresetIso(id, REFERENCE));
}

describe("christmasLiveTestPresetIso", () => {
  it("lands the prelaunch preset before the Nov 15 update", () => {
    const at = pinnedAt("prelaunch");
    expect(at.getMonth()).toBe(10);
    expect(at.getDate()).toBe(5);
    expect(at.getTime()).toBeLessThan(new Date(2026, 10, 15, 0, 0, 0, 0).getTime());
  });

  it("lands the before preset between Nov 15 and the stage opening", () => {
    const at = pinnedAt("before");
    expect(at.getTime()).toBeGreaterThan(new Date(2026, 10, 15, 0, 0, 0, 0).getTime());
    expect(christmasLivePhase(at)).toBe("before");
  });

  it("opens the stage at 6:01 PM on Dec 25", () => {
    const at = pinnedAt("live-open");
    expect(at.getMonth()).toBe(11);
    expect(at.getDate()).toBe(25);
    expect(at.getHours()).toBe(18);
    expect(at.getMinutes()).toBe(1);
    expect(christmasLivePhase(at)).toBe("live");
  });

  it("is still live on the second day of the 48-hour window", () => {
    const at = pinnedAt("live-mid");
    expect(at.getDate()).toBe(26);
    expect(christmasLivePhase(at)).toBe("live");
  });

  it("closes the stage at 6:01 PM on Dec 27", () => {
    const at = pinnedAt("after");
    expect(at.getDate()).toBe(27);
    expect(at.getHours()).toBe(18);
    expect(christmasLivePhase(at)).toBe("after");
  });

  it("matches the phase each preset advertises", () => {
    for (const preset of CHRISTMAS_LIVE_TEST_PRESETS) {
      const at = pinnedAt(preset.id);
      if (preset.phase === "prelaunch") {
        expect(at.getTime()).toBeLessThan(new Date(2026, 10, 15, 0, 0, 0, 0).getTime());
      } else {
        expect(christmasLivePhase(at)).toBe(preset.phase);
      }
    }
  });

  it("uses the year of the supplied clock, so it works in any season", () => {
    const next = new Date(2031, 2, 9, 8, 0, 0, 0);
    expect(new Date(christmasLiveTestPresetIso("live-open", next)).getFullYear()).toBe(2031);
  });
});

describe("activeChristmasLiveTestPreset", () => {
  it("returns the preset that produced the pinned moment", () => {
    for (const preset of CHRISTMAS_LIVE_TEST_PRESETS) {
      const iso = christmasLiveTestPresetIso(preset.id, REFERENCE);
      expect(activeChristmasLiveTestPreset(iso)?.id).toBe(preset.id);
    }
  });

  it("returns null for no pin, a bad pin or a hand-written moment", () => {
    expect(activeChristmasLiveTestPreset(null)).toBeNull();
    expect(activeChristmasLiveTestPreset("not-a-date")).toBeNull();
    expect(
      activeChristmasLiveTestPreset(new Date(2026, 11, 25, 12, 0, 0).toISOString()),
    ).toBeNull();
  });
});

describe("christmasLiveTestStateLabel", () => {
  it("names each state", () => {
    expect(christmasLiveTestStateLabel(pinnedAt("prelaunch"))).toBe("Update countdown");
    expect(christmasLiveTestStateLabel(pinnedAt("before"))).toBe("Counting down to the stage");
    expect(christmasLiveTestStateLabel(pinnedAt("live-open"))).toBe("Stage open");
    expect(christmasLiveTestStateLabel(pinnedAt("live-mid"))).toBe("Stage open");
    expect(christmasLiveTestStateLabel(pinnedAt("after"))).toBe("Stage closed");
  });
});

describe("owner gate", () => {
  it("only lets @drewmclawhorn3 through", () => {
    expect(isChristmasTestOwner("drewmclawhorn3")).toBe(true);
    expect(isChristmasTestOwner("@DrewMcLawhorn3")).toBe(true);
    expect(isChristmasTestOwner("someone-else")).toBe(false);
    expect(isChristmasTestOwner(null)).toBe(false);
    expect(isChristmasTestOwner("")).toBe(false);
  });
});

describe("ChristmasLiveTestCard", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("lists every preset", () => {
    render(<ChristmasLiveTestCard />);
    for (const preset of CHRISTMAS_LIVE_TEST_PRESETS) {
      expect(screen.getByText(preset.label)).toBeTruthy();
    }
  });

  it("pins the clock when a preset is picked", () => {
    render(<ChristmasLiveTestCard />);
    fireEvent.click(screen.getByText("Dec 25, 6:00 PM — stage opens"));

    const raw = window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY);
    expect(raw).toBeTruthy();
    expect(christmasLivePhase(new Date(raw as string))).toBe("live");
    expect(activeChristmasLiveTestPreset(raw)?.id).toBe("live-open");
  });

  it("shows the state that the pinned clock lands in", () => {
    render(<ChristmasLiveTestCard />);
    fireEvent.click(screen.getByText("Dec 27, 6:00 PM — stage closes"));
    expect(screen.getByText("Stage closed")).toBeTruthy();
  });

  it("goes back to the real clock", () => {
    render(<ChristmasLiveTestCard />);
    fireEvent.click(screen.getByText("Dec 26, 8:00 PM — mid-event"));
    expect(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY)).toBeTruthy();

    fireEvent.click(screen.getByText("Back to real time"));
    expect(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY)).toBeNull();
  });

  it("starts on the real clock with nothing pinned", () => {
    render(<ChristmasLiveTestCard />);
    expect(screen.getByText("real time")).toBeTruthy();
    expect(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY)).toBeNull();
  });
});

describe("setChristmasLiveTestClock", () => {
  afterEach(() => {
    setChristmasLiveTestClock(null);
  });

  it("round-trips a pin and clears it", () => {
    setChristmasLiveTestClock("2026-12-26T20:00:00.000Z");
    expect(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY)).toBe(
      "2026-12-26T20:00:00.000Z",
    );
    setChristmasLiveTestClock(null);
    expect(window.localStorage.getItem(CHRISTMAS_LIVE_TEST_CLOCK_KEY)).toBeNull();
  });
});
