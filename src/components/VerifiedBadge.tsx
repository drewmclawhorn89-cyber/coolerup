import { BadgeCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { verifiedAccountsOptions } from "@/lib/accountVerification";

export function VerifiedBadge({ username }: { username: string }) {
  const { data } = useQuery(verifiedAccountsOptions);
  if (!data?.has(username.toLowerCase())) return null;
  return (
    <span title="Verified account" role="img" aria-label="Verified account" className="inline-flex shrink-0 align-middle text-verification">
      <BadgeCheck className="size-4 fill-verification stroke-verification-foreground" aria-hidden="true" />
    </span>
  );
}