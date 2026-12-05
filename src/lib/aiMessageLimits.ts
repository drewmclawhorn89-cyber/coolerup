/** Daily Coolerup AI text messages per plan. Free accounts get 20. */
export const AI_DAILY_LIMITS: Record<string, number> = {
  free: 20,
  plus: 100,
  pro: 200,
  vip: 300,
  all: 300,
};

export function aiDailyLimit(planId: string | null | undefined): number {
  return (planId && AI_DAILY_LIMITS[planId]) || AI_DAILY_LIMITS.free!;
}

export function aiLimitMessage(planId: string | null | undefined): string {
  const limit = aiDailyLimit(planId);
  if (planId === "vip" || planId === "all")
    return `You've used all ${limit} Coolerup AI messages for today. More tomorrow.`;
  if (planId === "pro")
    return `You've used all ${limit} messages for today. Get VIP for 300 a day.`;
  if (planId === "plus")
    return `You've used all ${limit} messages for today. Get Pro for 200 a day or VIP for 300.`;
  return `You've used your ${limit} free messages for today. Get Plus for 100 a day, Pro for 200 or VIP for 300.`;
}
