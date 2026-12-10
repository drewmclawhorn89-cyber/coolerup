import {
  VIDEO_SOURCE_OPTIONS,
  VIDEO_SOURCE_QUESTION,
  type VideoSourceChoice,
} from "@/lib/videoSource";

/**
 * Required "Where did this video come from?" picker shown at the top of both
 * posting screens. Nothing is selected by default: the creator has to tap one.
 */
export function VideoSourcePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: VideoSourceChoice | null;
  onChange: (next: VideoSourceChoice) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={VIDEO_SOURCE_QUESTION}
      aria-required="true"
      className="rounded-xl border p-3"
      style={{ backgroundColor: "#000", borderColor: "rgba(255,255,255,0.16)", color: "#fff" }}
    >
      <p className="text-sm font-semibold" style={{ color: "#fff" }}>
        {VIDEO_SOURCE_QUESTION} <span className="text-primary">*</span>
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {VIDEO_SOURCE_OPTIONS.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              className={`min-h-11 rounded-lg border px-2 py-2 text-sm font-semibold transition disabled:opacity-50 ${
                selected ? "border-primary bg-primary text-primary-foreground" : ""
              }`}
              style={
                selected
                  ? undefined
                  : {
                      borderColor: "rgba(255,255,255,0.22)",
                      backgroundColor: "rgba(255,255,255,0.08)",
                      color: "#fff",
                    }
              }
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs" style={{ color: "rgba(255,255,255,0.6)" }}>
        {value === null
          ? "Pick one to post."
          : value === "coolerup"
            ? "Downloads of this video get the Coolerup mark."
            : "Downloads keep this video exactly as it is, with no Coolerup mark added."}
      </p>
    </div>
  );
}
