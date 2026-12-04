import { useCallback, useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

type Listener = () => void;

const FALLBACK_APP_URL = "https://coolerup.lovable.app";

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedOverride = false;
let initialized = false;
const listeners = new Set<Listener>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

export function detectStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const mediaMatches =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    typeof navigator !== "undefined" &&
    "standalone" in navigator &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return Boolean(mediaMatches || iosStandalone);
}

export function detectEmbeddedContext(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function detectAndroidInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (!/android/i.test(ua)) return false;
  return /GSA\/|FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|; wv\)/i.test(ua);
}

export function getChromeOpenUrl(): string {
  if (typeof window === "undefined") return FALLBACK_APP_URL;
  if (window.location.protocol !== "https:") return FALLBACK_APP_URL;
  if (detectAndroidInAppBrowser()) {
    return `intent://${window.location.host}${window.location.pathname}${window.location.search}#Intent;scheme=https;package=com.android.chrome;end`;
  }
  return window.location.origin;
}

function handleBeforeInstallPrompt(event: Event) {
  event.preventDefault();
  deferredPrompt = event as BeforeInstallPromptEvent;
  notify();
}

function handleAppInstalled() {
  deferredPrompt = null;
  installedOverride = true;
  notify();
}

export function initPWAInstallListener(): void {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;
  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
}

export async function promptPWAInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const promptEvent = deferredPrompt;
  if (!promptEvent) return "unavailable";

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    deferredPrompt = null;
    if (choice?.outcome === "accepted") {
      installedOverride = true;
      notify();
      return "accepted";
    }
    notify();
    return "dismissed";
  } catch {
    deferredPrompt = null;
    notify();
    return "unavailable";
  }
}

export function usePWAInstall() {
  const [canInstall, setCanInstall] = useState(() => Boolean(deferredPrompt));
  const [installed, setInstalled] = useState(() => installedOverride || detectStandaloneMode());
  const [chromeUrl, setChromeUrl] = useState(FALLBACK_APP_URL);
  const [needsChromeHandoff, setNeedsChromeHandoff] = useState(false);

  useEffect(() => {
    initPWAInstallListener();

    const sync = () => {
      setCanInstall(Boolean(deferredPrompt));
      setInstalled(installedOverride || detectStandaloneMode());
      setChromeUrl(getChromeOpenUrl());
      setNeedsChromeHandoff(detectEmbeddedContext() || detectAndroidInAppBrowser());
    };

    sync();
    listeners.add(sync);

    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    media?.addEventListener?.("change", sync);

    return () => {
      listeners.delete(sync);
      media?.removeEventListener?.("change", sync);
    };
  }, []);

  const install = useCallback(() => promptPWAInstall(), []);

  return {
    canInstall,
    installed,
    chromeUrl,
    needsChromeHandoff,
    install,
  };
}

export function __resetPWAInstallForTests(): void {
  if (typeof window !== "undefined" && initialized) {
    window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.removeEventListener("appinstalled", handleAppInstalled);
  }
  deferredPrompt = null;
  installedOverride = false;
  initialized = false;
  listeners.clear();
}
