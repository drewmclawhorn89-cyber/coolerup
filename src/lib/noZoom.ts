/**
 * Keeps the app at its normal size on every device.
 *
 * The viewport tag covers Android, and `touch-action` in styles.css covers
 * double-tap and most pinches. iPhone Safari ignores both for pinching, and
 * desktops zoom with Ctrl/⌘ + scroll, pinch on a trackpad, or Ctrl/⌘ with
 * plus, minus or zero, so those are cancelled here. Only the browser's page
 * zoom is cancelled; the events still reach the app's own handlers.
 */

/** True for the keyboard shortcuts that change the browser's page zoom. */
export function isZoomShortcut(e: {
  ctrlKey: boolean;
  metaKey: boolean;
  key: string;
}): boolean {
  if (!e.ctrlKey && !e.metaKey) return false;
  return e.key === "+" || e.key === "-" || e.key === "=" || e.key === "_" || e.key === "0";
}

export function installNoZoom(): () => void {
  if (typeof window === "undefined") return () => {};
  const cancel = (e: Event) => e.preventDefault();
  const onTouchMove = (e: TouchEvent) => {
    if (e.target instanceof Element && e.target.closest("[data-map-surface]")) return;
    if (e.touches.length > 1) e.preventDefault();
  };
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) e.preventDefault();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isZoomShortcut(e)) e.preventDefault();
  };
  const active = { passive: false } as const;
  const gestures = ["gesturestart", "gesturechange", "gestureend"] as const;
  for (const name of gestures) document.addEventListener(name, cancel, active);
  document.addEventListener("touchmove", onTouchMove, active);
  window.addEventListener("wheel", onWheel, active);
  window.addEventListener("keydown", onKeyDown);
  return () => {
    for (const name of gestures) document.removeEventListener(name, cancel);
    document.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
  };
}
