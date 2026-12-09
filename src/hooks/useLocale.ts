"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
/** Matches the server's rendering so hydration never mismatches; switches to the browser's locale right after. */
const SERVER_LOCALE = "en-US";

/** The browser's preferred locale for dates, times and numbers. */
export function useLocale(): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => (typeof navigator !== "undefined" && navigator.language) || SERVER_LOCALE,
    () => SERVER_LOCALE
  );
}
