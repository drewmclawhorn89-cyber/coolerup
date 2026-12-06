import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { StageLand } from "@/components/StageLand";

/**
 * The land the stage stands in.
 *
 * The scene is decorative, so the tests focus on the two things that could
 * actually break: it must render the same markup twice (no hydration
 * mismatch from the pseudo-random stars and snow) and it must stay out of the
 * way of the UI and of screen readers.
 */

afterEach(cleanup);

describe("StageLand", () => {
  it("is hidden from assistive tech and never eats clicks", () => {
    const { container } = render(<StageLand live />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(root.className).toContain("pointer-events-none");
  });

  it("renders the same markup twice, so SSR and the client agree", () => {
    const first = render(<StageLand live />).container.innerHTML;
    const second = render(<StageLand live />).container.innerHTML;
    expect(first).toBe(second);
  });

  it("draws the land, not just the stage", () => {
    const { container } = render(<StageLand live />);
    const html = container.innerHTML;
    // sky, moon, aurora, mountains, village, trees, lake, snow and the stage
    for (const id of ["sky", "moonGlow", "auroraA", "farRange", "nearRange", "snowGround", "ice"]) {
      expect(html).toContain(`url(#${id})`);
    }
    expect(container.querySelectorAll("path").length).toBeGreaterThan(30);
  });

  it("falls snow", () => {
    const { container } = render(<StageLand live />);
    expect(container.querySelectorAll(".stage-land-snow").length).toBe(46);
  });

  it("lights the stage brighter when someone is on", () => {
    const dark = render(<StageLand live={false} />).container.innerHTML;
    cleanup();
    const lit = render(<StageLand live />).container.innerHTML;
    expect(dark).not.toBe(lit);
    // The spotlight pool is the only thing that changes.
    expect(dark).toContain('stop-opacity="0.22"');
    expect(lit).toContain('stop-opacity="0.5"');
  });
});
