import { Check } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  QUALITY_OPTIONS,
  renditionLabel,
  resolveRendition,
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
  onSelect,
  onClose,
}: {
  open: boolean;
  quality: QualityId;
  /** Used to spell out what Auto is doing right now. */
  effectiveType?: EffectiveType;
  /** Optional connection downlink in Mbps for Auto 4K/8K display. */
  downlink?: number;
  onSelect: (quality: QualityId) => void;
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

  const autoPicks = renditionLabel(resolveRendition("auto", effectiveType, undefined, downlink));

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
        className="absolute bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 flex max-h-[75dvh] w-60 flex-col overflow-hidden rounded-xl border border-white/10 bg-black/90 p-2 text-white shadow-2xl backdrop-blur"
      >
        <p className="shrink-0 px-2 pb-1 pt-0.5 text-[11px] font-bold uppercase tracking-widest text-white/50">
          Quality
        </p>
        <div className="flex flex-col overflow-y-auto overscroll-contain">
          {QUALITY_OPTIONS.map((option) => {
            const active = quality === option.id;
            const hint = option.id === "auto" ? `Auto \u00b7 playing ${autoPicks}` : option.hint;
            const isUhd = option.id === "8k" || option.id === "4k";
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => {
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
                        active ? "text-white" : "text-gray-300"
                      }`}
                    >
                      {option.label}
                    </span>
                    {isUhd && (
                      <span className="rounded bg-white/15 px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-[#25F4EE]">
                        UHD
                      </span>
                    )}
                  </span>
                  {hint && (
                    <span className="block truncate text-[10px] leading-tight text-white/45">
                      {hint}
                    </span>
                  )}
                </span>
                {active && <Check className="h-4 w-4 shrink-0 text-[#1ce783]" />}
              </button>
            );
          })}
        </div>
        <p className="shrink-0 px-2 pt-1 text-[10px] leading-tight text-white/35">
          Auto adjusts up to 4K &amp; 8K based on your connection.
        </p>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(picker, document.body);
  }
  return picker;
}
