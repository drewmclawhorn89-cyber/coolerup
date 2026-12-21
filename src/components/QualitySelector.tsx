import { Check, Lock } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  QUALITY_OPTIONS,
  renditionLabel,
  resolveRendition,
  type MaxAllowedQuality,
  type QualityId,
} from "@/lib/videoQuality";
import { closeBottomSheetOverlay, openBottomSheetOverlay } from "@/lib/commentsOverlay";
import type { EffectiveType } from "@/lib/network";

/**
 * TikTok-style quality picker.
 *
 * Opens from the Quality tile in the Share sheet (or a long press on the video).
 * White text on a translucent black panel, rounded corners, a checkmark on the
 * active row, and a short hint under each label.
 */
export function QualitySelector({
  open,
  quality,
  effectiveType = "unknown",
  downlink,
  has4k = true,
  has8k = true,
  onSelect,
  onUpgradeRequired,
  onClose,
}: {
  open: boolean;
  quality: QualityId;
  /** Used to spell out what Auto is doing right now. */
  effectiveType?: EffectiveType;
  /** Optional connection downlink in Mbps for Auto 4K/8K display. */
  downlink?: number;
  /** Whether 4K is unlocked through Pro, VIP, or All Access. */
  has4k?: boolean;
  /** Whether 8K is unlocked through VIP or All Access. */
  has8k?: boolean;
  onSelect: (quality: QualityId) => void;
  /** Called when viewer picks locked 4K or 8K so the checkout modal can open. */
  onUpgradeRequired?: (planId: "4k" | "8k") => void;
  onClose: () => void;
}) {
  // Hide the mobile bottom nav while the picker is up, like every other sheet.
  useEffect(() => {
    if (!open) return;
    openBottomSheetOverlay();
    return () => closeBottomSheetOverlay();
  }, [open]);

  // Escape closes, like every other sheet in the app.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const maxAllowed: MaxAllowedQuality = has8k ? "8k" : has4k ? "4k" : "1080p";
  const autoPicks = renditionLabel(
    resolveRendition("auto", effectiveType, undefined, downlink, maxAllowed),
  );

  const picker = (
    <div
      className="fixed inset-0 z-[90]"
      onClick={onClose}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-label="Video quality"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="absolute bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 flex max-h-[75dvh] w-64 flex-col overflow-hidden rounded-xl border border-white/10 bg-black/90 p-2 text-white shadow-2xl backdrop-blur"
      >
        <p className="shrink-0 px-2 pb-1 pt-0.5 text-[11px] font-bold uppercase tracking-widest text-white/50">
          Quality
        </p>
        <div className="flex flex-col overflow-y-auto overscroll-contain">
          {QUALITY_OPTIONS.map((option) => {
            const locked4k = option.id === "4k" && !has4k;
            const locked8k = option.id === "8k" && !has8k;
            const locked = locked4k || locked8k;
            const active = quality === option.id && !locked;
            const requiredPlan =
              option.id === "8k" ? "8K" : option.id === "4k" ? "4K" : null;
            const hint =
              option.id === "auto"
                ? `Auto \u00b7 playing ${autoPicks}`
                : locked && requiredPlan
                  ? `${option.hint} \u00b7 ${requiredPlan}`
                  : option.hint;
            const isUhd = option.id === "8k" || option.id === "4k";
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => {
                  if (locked4k) {
                    onUpgradeRequired?.("4k");
                    onClose();
                    return;
                  }
                  if (locked8k) {
                    onUpgradeRequired?.("8k");
                    onClose();
                    return;
                  }
                  onSelect(option.id);
                  onClose();
                }}
                aria-pressed={active}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                  active ? "bg-white/15" : "hover:bg-white/10"
                }`}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`block text-sm font-semibold leading-tight ${
                        active ? "text-white" : locked ? "text-white/60" : "text-gray-300"
                      }`}
                    >
                      {option.label}
                    </span>
                    {isUhd && (
                      <span className="rounded bg-white/15 px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#25F4EE]">
                        {locked && requiredPlan ? requiredPlan : "UHD"}
                      </span>
                    )}
                  </span>
                  {hint && (
                    <span className="block truncate text-[10px] leading-tight text-white/45">
                      {hint}
                    </span>
                  )}
                </span>
                {locked ? (
                  <Lock className="h-3.5 w-3.5 shrink-0 text-white/55" />
                ) : (
                  active && <Check className="h-4 w-4 shrink-0 text-[#1ce783]" />
                )}
              </button>
            );
          })}
        </div>
        <p className="shrink-0 px-2 pt-1 text-[10px] leading-tight text-white/35">
          {has8k
            ? "Auto adjusts up to 4K & 8K based on your connection."
            : has4k
              ? "Auto adjusts up to 4K. 8K Ultra HD requires a standalone 8K subscription."
              : "1080p is free. 4K and 8K are available as standalone subscriptions."}
        </p>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(picker, document.body);
  }
  return picker;
}
