import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import { NewYearsCountdown } from "@/components/NewYearsCountdown";
import {
  isNewYearsBannerVisible,
  isNewYearsCountdownVisible,
  isNewYearsDay,
  newYearsCountdown,
} from "@/lib/newYears";

describe("New Year's date helpers", () => {
  it("keeps the countdown hidden before December 30", () => {
    expect(isNewYearsCountdownVisible(new Date("2026-12-29T23:59:59"))).toBe(false);
    expect(isNewYearsBannerVisible(new Date("2026-12-29T23:59:59"))).toBe(false);
    expect(isNewYearsBannerVisible(new Date("2026-12-25T18:00:00"))).toBe(false);
    expect(isNewYearsBannerVisible(new Date("2026-07-04T12:00:00"))).toBe(false);
  });

  it("shows the countdown strictly on December 30 and December 31", () => {
    expect(isNewYearsCountdownVisible(new Date("2026-12-30T00:00:00"))).toBe(true);
    expect(isNewYearsCountdownVisible(new Date("2026-12-30T10:41:18"))).toBe(true);
    expect(isNewYearsCountdownVisible(new Date("2026-12-31T23:59:59"))).toBe(true);
    expect(isNewYearsCountdownVisible(new Date("2027-01-01T00:00:00"))).toBe(false);
  });

  it("celebrates on Jan 1 and hides completely from Jan 2 until next Dec 30", () => {
    expect(isNewYearsDay(new Date("2027-01-01T00:00:00"))).toBe(true);
    expect(isNewYearsDay(new Date("2027-01-01T23:59:59"))).toBe(true);
    expect(isNewYearsBannerVisible(new Date("2027-01-01T12:00:00"))).toBe(true);

    expect(isNewYearsDay(new Date("2027-01-02T00:00:00"))).toBe(false);
    expect(isNewYearsBannerVisible(new Date("2027-01-02T00:00:00"))).toBe(false);
  });

  it("computes remaining days, hours, minutes, seconds accurately", () => {
    const left = newYearsCountdown(new Date("2026-12-30T00:00:00"));
    expect(left.targetYear).toBe(2027);
    expect(left.days).toBe(2);
    expect(left.hours).toBe(0);
    expect(left.minutes).toBe(0);
    expect(left.seconds).toBe(0);

    const lastMinute = newYearsCountdown(new Date("2026-12-31T23:59:45"));
    expect(lastMinute.targetYear).toBe(2027);
    expect(lastMinute.days).toBe(0);
    expect(lastMinute.hours).toBe(0);
    expect(lastMinute.minutes).toBe(0);
    expect(lastMinute.seconds).toBe(15);
  });

  it("repeats every year automatically, including leap years", () => {
    for (const year of [2026, 2027, 2028, 2030, 2044]) {
      expect(isNewYearsBannerVisible(new Date(year, 11, 29, 23, 59, 59))).toBe(false);
      expect(isNewYearsCountdownVisible(new Date(year, 11, 30, 0, 0, 0))).toBe(true);
      expect(isNewYearsCountdownVisible(new Date(year, 11, 31, 23, 59, 59))).toBe(true);
      expect(isNewYearsDay(new Date(year + 1, 0, 1, 12, 0, 0))).toBe(true);
      expect(isNewYearsBannerVisible(new Date(year + 1, 0, 2, 0, 0, 0))).toBe(false);
    }
  });
});

describe("NewYearsCountdown component", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders nothing before December 30", () => {
    vi.setSystemTime(new Date("2026-12-29T23:59:59"));
    const { container } = render(<NewYearsCountdown />);
    expect(container.textContent).toBe("");
  });

  it("counts down to midnight Jan 1 and ticks every second", () => {
    vi.setSystemTime(new Date("2026-12-30T00:00:00"));
    render(<NewYearsCountdown />);
    expect(screen.getByText(/New Year 2027 in/)).toBeTruthy();
    expect(screen.getByText("2d 0h 0m 0s")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText("1d 23h 59m 57s")).toBeTruthy();
  });

  it("flips to Happy New Year at midnight and disappears on Jan 2", () => {
    vi.setSystemTime(new Date("2026-12-31T23:59:58"));
    const { container } = render(<NewYearsCountdown />);
    expect(container.textContent).toContain("New Year 2027 in");
    expect(container.textContent).toContain("0d 0h 0m 2s");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.textContent).toContain("Happy New Year 2027!");
    expect(container.textContent).not.toContain("in 365d");

    cleanup();
    vi.setSystemTime(new Date("2027-01-02T00:00:00"));
    const afterJan1 = render(<NewYearsCountdown />);
    expect(afterJan1.container.textContent).toBe("");
  });

  it("comes back automatically on December 30 next year", () => {
    vi.setSystemTime(new Date("2027-12-29T23:59:59"));
    let view = render(<NewYearsCountdown />);
    expect(view.container.textContent).toBe("");
    view.unmount();

    vi.setSystemTime(new Date("2027-12-30T12:00:00"));
    view = render(<NewYearsCountdown />);
    expect(view.container.textContent).toContain("New Year 2028 in");
    expect(view.container.textContent).toContain("1d 12h 0m 0s");
  });
});
