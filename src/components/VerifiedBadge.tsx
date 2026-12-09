import { BadgeCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { botAccountsOptions, verifiedAccountsOptions } from "@/lib/accountVerification";
import { planBadgeOptions } from "@/lib/planBadges";

export function VerifiedBadge({
  username,
  showPlan = true,
}: {
  username: string;
  /**
   * Subscription pills (Plus / Pro / VIP) are hidden on video surfaces: a
   * viewer should not see which plan the person posting happens to pay for.
   * Verified checks and Bot labels are unaffected.
   */
  showPlan?: boolean;
}) {
  const { data } = useQuery(verifiedAccountsOptions);
  const { data: bots } = useQuery(botAccountsOptions);
  const { data: planBadge } = useQuery({
    ...planBadgeOptions(username),
    enabled: showPlan,
  });
  const key = username.toLowerCase();
  const planLabel = planBadge === "vip" ? "VIP" : planBadge === "pro" ? "Pro" : "Plus";
  return (
    <>
      {data?.has(key) && (
        <span
          title="Verified account"
          role="img"
          aria-label="Verified account"
          className="inline-flex shrink-0 align-middle text-verification"
        >
          <BadgeCheck
            className="size-4 fill-verification stroke-verification-foreground"
            aria-hidden="true"
          />
        </span>
      )}
      {showPlan && planBadge && (
        <span
          title={`${planLabel} subscriber`}
          role="img"
          aria-label={`${planLabel} subscriber`}
          className="inline-flex shrink-0 rounded bg-primary px-1.5 text-[10px] font-bold uppercase text-primary-foreground align-middle"
        >
          {planLabel}
        </span>
      )}
      {bots?.has(key) && (
        <span
          title="Automated bot account"
          className="ml-1 inline-flex shrink-0 items-center rounded bg-secondary px-1.5 text-[10px] font-bold uppercase text-secondary-foreground align-middle"
        >
          Bot
        </span>
      )}
    </>
  );
}
