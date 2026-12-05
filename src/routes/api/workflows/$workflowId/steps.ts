// To take ownership, delete this banner line; the plugin then leaves the file alone.
// route: /api/workflows/$workflowId/steps
// emitted to: src/routes/api/workflows/$workflowId/steps.ts

import { createFileRoute } from "@tanstack/react-router";

import { createStepsHandler } from "@lovable.dev/workflows-sdk";

import workflows from "@/lib/workflows/index";

export const Route = createFileRoute("/api/workflows/$workflowId/steps")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: createStepsHandler(workflows, { workflowIdParam: "workflowId" }),
    },
  },
});
