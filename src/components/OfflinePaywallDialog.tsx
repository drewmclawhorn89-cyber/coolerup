import { Lock } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/useAuth";
import { offlinePlan } from "@/lib/subscriptions";
import { startSubscriptionTrial } from "@/lib/subscriptionTrials.functions";
import { hasUsedTrial, saveAccountTrial } from "@/lib/trial";

/**
 * Shown whenever a free account tries to turn on Offline Mode or download a
 * video. Nothing is downloaded until the plan or 1-month trial is active.
 */
export function OfflinePaywallDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const auth = useAuth();
  const plan = offlinePlan();
  const canStartTrial = Boolean(auth.handle) && !hasUsedTrial(auth.handle, plan.id);

  const startFreeTrial = async () => {
    if (!auth.handle) {
      onClose();
      void auth.signIn();
      return;
    }
    try {
      const result = await startSubscriptionTrial({ data: { planId: plan.id } });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      saveAccountTrial(auth.handle, result.trial);
      toast.success(`1-month free ${plan.label} trial started`);
      onClose();
    } catch {
      toast.error("Couldn't start your free trial. Try again.");
    }
  };

  const subscribe = () => {
    onClose();
    window.location.href = "/settings?subscriptions=1";
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="border-white/15 bg-black text-white sm:max-w-sm">
        <DialogHeader>
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
            <Lock className="h-6 w-6 text-white" />
          </div>
          <DialogTitle className="mt-3 text-center text-lg font-bold text-white">
            Offline Mode is for Paid Subscribers
          </DialogTitle>
          <DialogDescription className="text-center text-sm text-white/70">
            Offline Mode is included with every paid plan — Plus, Pro and VIP. Try it free for one
            month or subscribe to download videos and watch them without a connection.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2 flex-col gap-2 sm:flex-col">
          {canStartTrial && (
            <button
              type="button"
              onClick={() => void startFreeTrial()}
              className="w-full rounded-md border border-white/25 bg-white/15 px-4 py-2 font-semibold text-white transition hover:bg-white/25"
            >
              Start 1-month free trial ({plan.label})
            </button>
          )}
          <button
            type="button"
            onClick={subscribe}
            className="w-full rounded-md bg-white px-4 py-2 font-semibold text-black transition hover:bg-white/90"
          >
            Subscribe · from ${plan.price.toFixed(2)}/mo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-md border border-white/20 px-4 py-2 font-medium text-white transition hover:bg-white/10"
          >
            Not now
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
