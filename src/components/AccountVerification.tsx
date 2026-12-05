import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { followerRequirementText, useFollowerRequirement } from "@/lib/followerRequirement";
import { VERIFICATION_CATEGORIES, verificationInputError } from "@/lib/accountVerification";

export function AccountVerification() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("creator");
  const [evidence, setEvidence] = useState("");
  const [explanation, setExplanation] = useState("");
  const [busy, setBusy] = useState(false);
  const followers = useFollowerRequirement();
  const request = useQuery({
    queryKey: ["my-account-verification", auth.user?.id],
    enabled: Boolean(auth.user),
    queryFn: async () => {
      const uid = auth.user?.id;
      if (!uid) return null;
      const { data, error } = await supabase.from("account_verification_requests").select("status, review_reason, submitted_at").eq("user_id", uid).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const status = request.data?.status;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const inputError = verificationInputError(evidence, explanation);
    if (inputError) { toast.error(inputError); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc("submit_account_verification", {
        _category: category, _evidence_url: evidence.trim(), _explanation: explanation.trim(),
      });
      if (error) throw error;
      await request.refetch();
      setOpen(false);
      toast.success("Verification request submitted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't submit your request. Try again.");
    } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="account-verification-heading" className="space-y-3 border-y border-border py-5">
      <div className="flex items-center gap-2">
        <BadgeCheck className="size-5 shrink-0 text-verification" />
        <h2 id="account-verification-heading" className="font-semibold">Account verification</h2>
      </div>
      {!auth.user ? (
        <Button variant="outline" onClick={() => void auth.signIn()}>Sign in to request verification</Button>
      ) : request.isPending ? (
        <p className="text-sm text-muted-foreground">Checking verification…</p>
      ) : request.isError ? (
        <div className="space-y-2"><p className="text-sm text-destructive">Couldn't load verification status.</p><Button variant="outline" onClick={() => void request.refetch()}>Try again</Button></div>
      ) : status === "approved" ? (
        <p className="text-sm text-foreground">Your account is verified.</p>
      ) : status === "pending" ? (
        <div className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">Your verification request is in review.</p>
          <Button variant="outline" size="sm" onClick={() => void request.refetch()}>Refresh status</Button>
        </div>
      ) : (
        <>
          {status === "rejected" && <p className="break-words text-sm text-destructive">Not approved: {request.data?.review_reason}</p>}
          {!followers.loading && !followers.met ? (
            <p className="text-sm text-muted-foreground">{followerRequirementText(followers.count)}</p>
          ) : !open ? (
            <Button variant="outline" onClick={() => setOpen(true)}><BadgeCheck className="size-4" />{status === "rejected" ? "Request verification again" : "Request verification"}</Button>
          ) : (
            <form onSubmit={(event) => void submit(event)} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="verification-category" className="text-sm font-medium">Account category</label>
                <select id="verification-category" value={category} onChange={(event) => setCategory(event.target.value)} disabled={busy} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground">
                  {VERIFICATION_CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="verification-evidence" className="text-sm font-medium">Official website or public profile</label>
                <Input id="verification-evidence" type="url" placeholder="https://" required maxLength={500} value={evidence} onChange={(event) => setEvidence(event.target.value)} disabled={busy} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="verification-explanation" className="text-sm font-medium">Why should this account be verified?</label>
                <Textarea id="verification-explanation" required minLength={20} maxLength={2000} rows={4} value={explanation} onChange={(event) => setExplanation(event.target.value)} disabled={busy} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="secondary" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}Submit request</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}