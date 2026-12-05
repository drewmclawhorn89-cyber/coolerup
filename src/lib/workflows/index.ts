import { defineSchedule, hourly, registerWorkflows } from "@lovable.dev/workflows-sdk";
import { botActivity } from "./bot-activity";

const botSchedule = defineSchedule({
  id: "bot-activity-hourly",
  workflow: botActivity,
  cadence: hourly(),
  timeZone: "UTC",
  input: {},
  overlapPolicy: "skip",
  enabled: true,
});

export default registerWorkflows({ workflows: [botActivity], triggers: [botSchedule] });
