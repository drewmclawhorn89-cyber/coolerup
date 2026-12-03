import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { VERIFICATION_CATEGORIES } from "@/lib/accountVerification";

const FILTERS = ["pending", "approved", "rejected"] as const;
export function AccountVerificationAdmin() {
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("pending");
  const [limit, setLimit] = useState(100);
  const [busy, setBusy] = useState(false);
  const [declineId, setDeclineId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const queue = useQuery({
    queryKey: ["account-verification-queue", auth.user?.id, filter, limit],
    enabled: auth.isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("account_verification_requests").select("*, profiles(handle, display_name)").eq("status", filter).order("submitted_at", { ascending: false }).limit(limit);
      if (error) throw error;
      return data ?? [];
    },
  });
  const review = async (userId: string, approve: boolean) => {
    setBusy(true);
    try {
      const { error } = await supabase.rpc("review_account_verification", { _user_id: userId, _approve: approve, ...(!approve ? { _reason: reason.trim() } : {}) });
      if (error) throw error;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account-verification-queue"] }),
        queryClient.invalidateQueries({ queryKey: ["my-account-verification"] }),
        queryClient.invalidateQueries({ queryKey: ["verified-accounts"] }),
      ]);
      setDeclineId(null);
      setReason("");
      toast.success(approve ? "Account verified" : "Verification declined or removed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this review. Refresh and try again.");
    } finally { setBusy(false); }
  };
  if (!auth.isAdmin) return null;
  return (
    <section aria-label="Account verification requests" className="space-y-4">
      <h2 className="text-lg font-semibold">Account verification requests</h2>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Verification status" className="flex gap-1">
          {FILTERS.map((value) => <Button key={value} size="sm" variant={filter === value ? "secondary" : "ghost"} aria-pressed={filter === value} onClick={() => { setFilter(value); setLimit(100); }}>{value === "pending" ? "Pending" : value === "approved" ? "Approved" : "Rejected"}</Button>)}
        </div>
        <Button size="icon" variant="outline" aria-label="Refresh verification requests" disabled={queue.isFetching} onClick={() => void queue.refetch()}><RefreshCw className={`size-4 ${queue.isFetching ? "animate-spin" : ""}`} /></Button>
      </div>
      {queue.isPending && <p className="text-sm text-muted-foreground">Loading requests…</p>}
      {queue.isError && <p className="text-sm text-destructive">Couldn't load requests. Try refreshing.</p>}
      {!queue.isPending && !queue.isError && !queue.data?.length && <p className="py-8 text-center text-sm text-muted-foreground">No {filter} verification requests.</p>}
      {queue.data?.map((row) => (
        <article key={row.user_id} className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              {row.profiles?.handle ? <Link to="/u/$username" params={{ username: row.profiles.handle }} className="break-all font-semibold">@{row.profiles.handle}</Link> : <p className="text-sm">Unavailable profile</p>}
              <p className="text-xs text-muted-foreground">{VERIFICATION_CATEGORIES.find((item) => item.value === row.category)?.label} · {new Date(row.submitted_at).toLocaleDateString()}</p>
            </div>
            <span className="text-xs capitalize text-muted-foreground">{row.status}</span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">{row.explanation}</p>
          <a href={row.evidence_url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-2 text-sm underline"><ExternalLink className="size-4 shrink-0" /><span className="break-all">{row.evidence_url}</span></a>
          {row.review_reason && <p className="break-words text-sm text-muted-foreground">Review: {row.review_reason}</p>}
          <div className="flex flex-wrap gap-2">
            {filter === "pending" && <Button variant="secondary" size="sm" disabled={busy} onClick={() => void review(row.user_id, true)}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Approve</Button>}
            {filter !== "rejected" && <Button variant="outline" size="sm" disabled={busy} onClick={() => { setReason(""); setDeclineId(row.user_id); }}><X className="size-4" />{filter === "approved" ? "Remove verification" : "Reject"}</Button>}
          </div>
        </article>
      ))}
      {queue.data?.length === limit && <Button variant="outline" onClick={() => setLimit((value) => value + 100)}>Load more requests</Button>}
      <Dialog open={Boolean(declineId)} onOpenChange={(open) => { if (!open && !busy) setDeclineId(null); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{filter === "approved" ? "Remove verification" : "Reject verification"}</DialogTitle></DialogHeader>
          <label htmlFor="verification-review-reason" className="text-sm">Reason shown to the account owner</label>
          <Textarea id="verification-review-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={4} disabled={busy} />
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={() => { if (declineId) void review(declineId, false); }}>{busy && <Loader2 className="size-4 animate-spin" />}Confirm</Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}