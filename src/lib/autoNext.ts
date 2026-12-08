import { useSyncExternalStore } from "react";

/** Device preference: when on, a finished feed video scrolls to the next one. */
const KEY = "coolerup-auto-next";
const EVENT = "coolerup-auto-next-changed";

export function isAutoNextEnabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

export function setAutoNextEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEY, String(enabled));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useAutoNext(): boolean {
  return useSyncExternalStore(subscribe, isAutoNextEnabled, () => false);
}

/** Scroll the feed to the card after the one holding `el`. Returns false at the end. */
export function scrollToNextFeedCard(el: Element): boolean {
  const slot = el.closest('[data-feed-slot="true"]') ?? el.closest(".feed-card");
  let next = slot?.nextElementSibling ?? null;
  while (
    next &&
    next.getAttribute("data-feed-slot") !== "true" &&
    !next.classList.contains("feed-card") &&
    !next.querySelector(".feed-card")
  ) {
    next = next.nextElementSibling;
  }
  if (!next && slot?.parentElement) {
    // Cards may each be wrapped; step to the wrapper's next sibling.
    let wrap: Element | null = slot.parentElement;
    while (wrap && !wrap.nextElementSibling?.querySelector(".feed-card")) {
      wrap = wrap.parentElement;
      if (!wrap || wrap.classList.contains("snap-y")) return false;
    }
    next = wrap?.nextElementSibling?.querySelector(".feed-card") ?? null;
  }
  if (!next) return false;
  const target =
    next.getAttribute("data-feed-slot") === "true" || next.classList.contains("feed-card")
      ? next
      : next.querySelector(".feed-card");
  if (!target) return false;

  const scroller = target.closest(".snap-y");
  if (scroller && typeof scroller.scrollTo === "function") {
    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = Math.max(0, Math.round(scroller.scrollTop + (targetRect.top - scrollerRect.top)));
    scroller.scrollTo({ top, behavior: "smooth" });
    return true;
  }

  target.scrollIntoView({ behavior: "smooth", block: "start" });
  return true;
}
