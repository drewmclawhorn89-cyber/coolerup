import { Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { offlinePlan } from "@/lib/subscriptions";

/**
 * Shown whenever an account without Plus/Pro/VIP tries to turn on Offline Mode
 * or download a video. Subscriptions are free and unlock by follower count
 * (Plus = 100 followers, Pro = 200, VIP = 300).
 */
export function OfflinePaywallDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const plan = offlinePlan();

  const goToSubscriptions = () => {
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
            Offline Mode requires {plan.label}
          </DialogTitle>
          <DialogDescription className="text-center text-sm text-white/70">
            All subscriptions are free — unlock {plan.label} at {plan.requiredFollowers} followers
            (Pro at 200, VIP at 300) to download videos and watch offline.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2 flex-col gap-2 sm:flex-col">
          <button
            type="button"
            onClick={goToSubscriptions}
            className="w-full rounded-md bg-white px-4 py-2 font-semibold text-black transition hover:bg-white/90"
          >
            Unlock {plan.label} — Free ({plan.requiredFollowers} followers)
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
