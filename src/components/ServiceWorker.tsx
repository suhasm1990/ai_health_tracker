"use client";

import { useEffect } from "react";

/** Registers the offline service worker in production builds (dev reloads would fight a cache). */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((err) => console.warn("Service worker registration failed:", err));
  }, []);
  return null;
}

/** Removes every offline copy of the user's data; call on sign-out and account deletion. */
export async function clearOfflineData(): Promise<void> {
  try {
    if ("caches" in window) await Promise.all((await caches.keys()).filter((k) => k.startsWith("aht-")).map((k) => caches.delete(k)));
  } catch {
    /* caches unavailable */
  }
}
