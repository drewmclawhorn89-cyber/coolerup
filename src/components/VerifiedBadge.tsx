import { BadgeCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { botAccountsOptions, verifiedAccountsOptions } from "@/lib/accountVerification";

export function VerifiedBadge({ username }: { username: string }) {
  const { data } = useQuery(verifiedAccountsOptions);
  const { data: bots } = useQuery(botAccountsOptions);
  const key = username.toLowerCase();
  return (
    <>
      {data?.has(key) && (
        <span title="Verified account" role="img" aria-label="Verified account" className="inline-flex shrink-0 align-middle text-verification">
          <BadgeCheck className="size-4 fill-verification stroke-verification-foreground" aria-hidden="true" />
        </span>
      )}
      {bots?.has(key) && (
        <span title="Automated bot account" className="ml-1 inline-flex shrink-0 items-center rounded bg-secondary px-1.5 text-[10px] font-bold uppercase text-secondary-foreground align-middle">
          Bot
        </span>
      )}
    </>
  );
}
