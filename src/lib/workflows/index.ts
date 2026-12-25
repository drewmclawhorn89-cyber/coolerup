import { daily, defineSchedule, registerWorkflows } from "@lovable.dev/workflows-sdk";
import { botActivity } from "./bot-activity";

const botSchedule = defineSchedule({
  id: "bot-activity-hourly",
  workflow: botActivity,
  cadence: daily({ at: [14] }),
  timeZone: "UTC",
  input: {},
  overlapPolicy: "skip",
  enabled: true,
});

export default registerWorkflows({ workflows: [botActivity], triggers: [botSchedule] });
