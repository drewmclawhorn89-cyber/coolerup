import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { ChristmasCountdown } from "@/components/ChristmasCountdown";
import { isChristmasCountdownVisible } from "@/lib/christmas";

describe("isChristmasCountdownVisible", () => {
  it("stays hidden across all dates once Christmas theme is off", () => {
    expect(isChristmasCountdownVisible(new Date("2026-11-01T12:00:00"))).toBe(false);
    expect(isChristmasCountdownVisible(new Date("2026-11-14T23:59:59"))).toBe(false);
    expect(isChristmasCountdownVisible(new Date("2026-11-15T00:00:00"))).toBe(false);
    expect(isChristmasCountdownVisible(new Date("2026-12-25T00:00:00"))).toBe(false);
    expect(isChristmasCountdownVisible(new Date("2027-01-02T00:00:00"))).toBe(false);
  });
});

describe("ChristmasCountdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing now that the Christmas theme is off", () => {
    vi.setSystemTime(new Date("2026-11-10T00:00:00"));
    const { container } = render(<ChristmasCountdown />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing in December and after Jan 1 2027", () => {
    vi.setSystemTime(new Date("2026-12-01T12:00:00"));
    expect(render(<ChristmasCountdown />).container.textContent).toBe("");

    vi.setSystemTime(new Date("2027-02-01T00:00:00"));
    expect(render(<ChristmasCountdown />).container.textContent).toBe("");
  });
});
