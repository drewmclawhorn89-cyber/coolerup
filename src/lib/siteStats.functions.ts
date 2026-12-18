import { createServerFn } from "@tanstack/react-start";
import type { PublicSiteStats } from "@/lib/siteStats.server";

export const getPublicSiteStatsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSiteStats> => {
    const { getPublicSiteStats } = await import("./siteStats.server");
    return getPublicSiteStats();
  },
);
