import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { ChristmasCountdown } from "@/components/ChristmasCountdown";
import { isChristmasCountdownVisible } from "@/lib/christmas";

describe("isChristmasCountdownVisible", () => {
  it("is visible on Nov 1 2026 (today)", () => {
    expect(isChristmasCountdownVisible(new Date("2026-11-01T12:00:00"))).toBe(true);
  });

  it("is visible one second before launch", () => {
    expect(isChristmasCountdownVisible(new Date("2026-11-14T23:59:59"))).toBe(true);
  });

  it("is hidden once the update is live", () => {
    expect(isChristmasCountdownVisible(new Date("2026-11-15T00:00:00"))).toBe(false);
    expect(isChristmasCountdownVisible(new Date("2026-12-25T00:00:00"))).toBe(false);
  });

  it("is hidden after Jan 1 2027", () => {
    expect(isChristmasCountdownVisible(new Date("2027-01-02T00:00:00"))).toBe(false);
  });

  it("comes back every November, not just in 2026", () => {
    for (const year of [2027, 2028, 2030, 2044]) {
      expect(isChristmasCountdownVisible(new Date(year, 10, 1, 12, 0, 0))).toBe(true);
      expect(isChristmasCountdownVisible(new Date(year, 10, 14, 23, 59, 59))).toBe(true);
      // hidden once the update goes live, then hidden again in the off-season
      expect(isChristmasCountdownVisible(new Date(year, 10, 15, 0, 0, 0))).toBe(false);
      expect(isChristmasCountdownVisible(new Date(year, 6, 4, 12, 0, 0))).toBe(false);
      expect(isChristmasCountdownVisible(new Date(year, 0, 2, 0, 0, 0))).toBe(false);
    }
  });
});

describe("ChristmasCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts down to Nov 15 2026", () => {
    vi.setSystemTime(new Date("2026-11-10T00:00:00"));
    render(<ChristmasCountdown />);
    expect(screen.getByText(/Christmas Update in 5d 0h 0m 0s/)).toBeTruthy();
  });

  it("ticks down every second", () => {
    vi.setSystemTime(new Date("2026-11-10T00:00:00"));
    render(<ChristmasCountdown />);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByText(/Christmas Update in 4d 23h 59m 57s/)).toBeTruthy();
  });

  it("switches to the Christmas Live countdown once the update goes live", () => {
    vi.setSystemTime(new Date("2026-11-14T23:59:58"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toContain("Christmas Update in");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    // One banner, not two: the same strip now points at the Dec 25 stage.
    expect(container.textContent).toContain("Coolerup Christmas Live");
    expect(container.textContent).toContain("Dec 25");
    expect(container.textContent).toContain("Set reminder");
    expect(container.textContent).not.toContain("Christmas Update in");
  });

  it("says the stage is on now during the 48-hour window", () => {
    vi.setSystemTime(new Date("2026-12-25T19:00:00"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toContain("Coolerup Christmas Live is on now");
    expect(container.textContent).toContain("Join the stage");
  });

  it("is still on now mid-event on Dec 26", () => {
    vi.setSystemTime(new Date("2026-12-26T12:00:00"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toContain("Coolerup Christmas Live is on now");
  });

  it("hides the next-year countdown after Dec 27 2026", () => {
    vi.setSystemTime(new Date("2026-12-28T12:00:00"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing in the off-season", () => {
    vi.setSystemTime(new Date("2027-02-01T00:00:00"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toBe("");
  });

  it("comes back the next year with the same countdown and stage", () => {
    // Nov 20 2027: counting down to the 2027 stage.
    vi.setSystemTime(new Date("2027-11-20T12:00:00"));
    let view = render(<ChristmasCountdown />);
    expect(view.container.textContent).toContain("Coolerup Christmas Live");
    expect(view.container.textContent).toContain("Dec 25");
    expect(view.container.textContent).toContain("Set reminder");
    view.unmount();

    // Dec 26 2027: the stage is on, mid 48-hour window.
    vi.setSystemTime(new Date("2027-12-26T12:00:00"));
    view = render(<ChristmasCountdown />);
    expect(view.container.textContent).toContain("is on now");
    expect(view.container.textContent).toContain("Join the stage");
    view.unmount();

    // Dec 28 2027: no next-year countdown until Nov 1 2028.
    vi.setSystemTime(new Date("2027-12-28T12:00:00"));
    view = render(<ChristmasCountdown />);
    expect(view.container.textContent).toBe("");
    view.unmount();

    vi.setSystemTime(new Date("2028-10-31T23:59:59"));
    view = render(<ChristmasCountdown />);
    expect(view.container.textContent).toBe("");
    view.unmount();

    vi.setSystemTime(new Date("2028-11-01T00:00:00"));
    view = render(<ChristmasCountdown />);
    expect(view.container.textContent).toContain("Christmas Update in");
  });
});
