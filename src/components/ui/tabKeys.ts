import type { KeyboardEvent } from "react";

/**
 * Arrow-key navigation for a WAI-ARIA tablist with roving tabindex: Left/Right (and Up/Down)
 * move to the previous/next tab, Home/End to the first/last, wrapping at the ends; the newly
 * selected tab gets focus. Give the selected tab tabIndex 0 and the others -1.
 */
export function onTabListKeyDown<T extends string>(e: KeyboardEvent<HTMLElement>, values: readonly T[], current: T, select: (value: T) => void) {
  const i = values.indexOf(current);
  const next =
    e.key === "ArrowRight" || e.key === "ArrowDown"
      ? values[(i + 1) % values.length]
      : e.key === "ArrowLeft" || e.key === "ArrowUp"
        ? values[(i - 1 + values.length) % values.length]
        : e.key === "Home"
          ? values[0]
          : e.key === "End"
            ? values[values.length - 1]
            : null;
  if (next === null) return;
  e.preventDefault();
  select(next);
  const tabs = e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
  tabs[values.indexOf(next)]?.focus();
}
