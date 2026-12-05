import { createWorkflow } from "@lovable.dev/workflows-sdk";
import { createBotAccount, runBotActions } from "@/lib/bots.server";

export const botActivity = createWorkflow({
  id: "bot-activity",
  version: "v1",
  description: "Every hour, adds a new labeled bot account and has a few bots follow, comment and repost.",
}).handler(async (ctx) => {
  const created = await ctx.step("create-bot", () => createBotAccount(), {
    meta: {
      title: "Create a bot account",
      description: `Creates one new account clearly labeled as a bot.
- Its name ends in "(Bot)" and it shows a Bot badge everywhere.
- Stops adding bots once there are 100.`,
    },
  });
  const actions = await ctx.step("bot-actions", () => runBotActions(), {
    meta: {
      title: "Have bots follow and comment",
      description: `Picks up to 5 random bots and has each one act once.
- Follows one public, non-banned person.
- Leaves one short friendly comment on a recent free video.
- Reposts one recent free video; bots never upload copies of other people's videos.
- Comments still go through the normal safety checks.`,
    },
  });
  return { created, ...actions };
});
