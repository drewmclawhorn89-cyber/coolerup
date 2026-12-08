/** Free text allowance is daily; subscribed tiers share a UTC calendar-month allowance. */
export const AI_MESSAGE_LIMITS: Record<string, number> = {
  free: 20,
  plus: 100,
  pro: 200,
  vip: 300,
  all: 300,
};

export function aiMessageAllowance(planId: string | null | undefined, now = new Date()) {
  const monthly = planId === "plus" || planId === "pro" || planId === "vip" || planId === "all";
  const startsAt = new Date(now);
  startsAt.setUTCHours(0, 0, 0, 0);
  if (monthly) startsAt.setUTCDate(1);
  return {
    limit: (planId && AI_MESSAGE_LIMITS[planId]) || 20,
    period: monthly ? "month" as const : "day" as const,
    startsAt: startsAt.toISOString(),
  };
}

export function aiLimitMessage(planId: string | null | undefined): string {
  const { limit } = aiMessageAllowance(planId);
  if (planId === "vip" || planId === "all")
    return `You've used all ${limit} Coolerup AI messages for this month. Your allowance resets on the first of next month at midnight UTC.`;
  if (planId === "pro")
    return `You've used all ${limit} messages for this month. Get VIP for 300 per month.`;
  if (planId === "plus")
    return `You've used all ${limit} messages for this month. Get Pro for 200 per month or VIP for 300 per month.`;
  return `You've used your ${limit} free messages for today. More tomorrow. Plus includes 100 per month, Pro 200 per month, and VIP 300 per month.`;
}
