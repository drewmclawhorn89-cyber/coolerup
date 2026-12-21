import type { VisiblePresence } from "@/lib/onlineStatus";

export function OnlineDot({
  visible,
  size = "md",
  className = "",
}: {
  visible: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  if (!visible) return null;
  const sizeClass =
    size === "sm" ? "h-2.5 w-2.5 border" : size === "lg" ? "h-4 w-4 border-2" : "h-3 w-3 border-2";
  return (
    <span
      data-testid="online-dot"
      aria-label="Online now"
      className={`inline-block shrink-0 rounded-full border-black bg-[#25D366] ${sizeClass} ${className}`}
    />
  );
}

export function OnlineStatusSubtitle({
  status,
  className = "",
  textColor,
}: {
  status: VisiblePresence;
  className?: string;
  textColor?: string | undefined;
}) {
  if (!status.visible) return null;
  if (status.isOnline) {
    return (
      <span
        data-testid="online-status-label"
        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
          textColor ? "" : "text-white/80"
        } ${className}`}
        style={textColor ? { color: textColor } : undefined}
      >
        <span className="h-2 w-2 rounded-full bg-[#25D366]" aria-hidden="true" />
        Active now
      </span>
    );
  }
  if (!status.statusText) return null;
  return (
    <span
      data-testid="last-active-text"
      className={`text-xs ${textColor ? "opacity-75" : "text-white/60"} ${className}`}
      style={textColor ? { color: textColor } : undefined}
    >
      {status.statusText}
    </span>
  );
}
