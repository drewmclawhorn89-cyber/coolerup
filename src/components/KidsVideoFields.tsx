import { Sparkles } from "lucide-react";
import { isKidsTextSafe, type VideoKidAgeGroup } from "@/lib/kidsMode";

const AGE_CHOICES: { value: VideoKidAgeGroup; label: string }[] = [
  { value: "all", label: "All Kids (3–12)" },
  { value: "younger", label: "Younger (3–5)" },
  { value: "older", label: "Older (6–9)" },
  { value: "tween", label: "Tween (10–12)" },
];

type KidsVideoFieldsProps = {
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
  ageGroup: VideoKidAgeGroup;
  onAgeGroupChange: (next: VideoKidAgeGroup) => void;
  caption?: string;
  username?: string | null | undefined;
  /** Disabled automatically when 18+ Mature or Paid is turned on. */
  blockedReason?: string | null;
  /** Compact translucent styling for the full-screen camera RecordDialog overlay. */
  variant?: "card" | "overlay";
};

export function KidsVideoFields({
  enabled,
  onEnabledChange,
  ageGroup,
  onAgeGroupChange,
  caption = "",
  username = "",
  blockedReason = null,
  variant = "card",
}: KidsVideoFieldsProps) {
  const textBlocked = !isKidsTextSafe(caption, username);
  const disabledReason =
    blockedReason ||
    (textBlocked ? "Remove adult words or links from your caption to send to Kids Mode." : null);

  const isOverlay = variant === "overlay";

  return (
    <div
      className={
        isOverlay
          ? "rounded-2xl border border-sky-400/35 bg-black/65 p-3 text-white backdrop-blur-sm"
          : "rounded-xl border border-sky-400/35 bg-sky-950/30 p-3 text-white"
      }
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Send to Coolerup Kids</p>
            <p className="text-xs text-white/70">
              {disabledReason
                ? disabledReason
                : enabled
                  ? "On — video can play inside Coolerup Kids."
                  : "Off — main feed only (recommended unless made for kids)."}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled && !disabledReason}
          aria-label="Send to Coolerup Kids"
          disabled={textBlocked && !enabled}
          onClick={() => onEnabledChange(!enabled)}
          className="relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-40"
          style={{
            backgroundColor: enabled && !disabledReason ? "#38bdf8" : "rgba(255,255,255,0.22)",
          }}
        >
          <span
            className="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all"
            style={{ left: enabled && !disabledReason ? "1.375rem" : "0.125rem" }}
          />
        </button>
      </div>

      {enabled && !disabledReason && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {AGE_CHOICES.map((opt) => {
            const active = ageGroup === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => onAgeGroupChange(opt.value)}
                className={`rounded-full px-2.5 py-1 text-xs font-bold transition ${
                  active
                    ? "bg-sky-400 text-slate-950"
                    : "border border-white/20 bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
