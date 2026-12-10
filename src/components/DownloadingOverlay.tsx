import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";

/**
 * Minimal centered "Downloading..." popup shown while a video download is
 * prepared in the background. Keeps watermark checks/encoding invisible.
 */
export function DownloadingOverlay({ open }: { open: boolean }) {
  if (!open) return null;

  const overlay = (
    <div
      role="status"
      aria-live="polite"
      aria-label="Downloading"
      data-testid="downloading-overlay"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[120] flex items-center justify-center p-4"
    >
      <div className="flex max-w-[calc(100vw-2rem)] items-center justify-center gap-3 rounded-2xl border border-white/15 bg-black px-6 py-4 text-white shadow-2xl">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-white" aria-hidden="true" />
        <span className="whitespace-nowrap text-sm font-semibold text-white">Downloading...</span>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(overlay, document.body);
  }
  return overlay;
}
