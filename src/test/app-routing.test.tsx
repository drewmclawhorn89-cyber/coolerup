import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  it("matches a page for / instead of falling back to not found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    const matches = router.matchRoutes("/");

    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });
});

describe("Gift routes", () => {
  const router = () => createRouter({ routeTree, context: { queryClient: new QueryClient() } });

  it("matches /coins/recharge", () => {
    const matches = router().matchRoutes("/coins/recharge");
    expect(matches.at(-1)?.routeId).toBe("/coins/recharge");
  });

  it("matches /live/dashboard", () => {
    const matches = router().matchRoutes("/live/dashboard");
    expect(matches.at(-1)?.routeId).toBe("/live/dashboard");
  });

  it("matches /v/$id for shared video links", () => {
    const matches = router().matchRoutes("/v/clip-123");
    expect(matches.at(-1)?.routeId).toBe("/v/$id");
  });
});
