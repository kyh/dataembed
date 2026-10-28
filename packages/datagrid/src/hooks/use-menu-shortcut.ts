import * as React from "react";

import { getIsEditableTarget } from "../lib/data-grid-dom";

/** Ctrl/Cmd+Shift+`key` (outside text fields) calls `onToggle`, while `enabled`. */
export const useMenuShortcut = (key: string, enabled: boolean, onToggle: () => void): void => {
  const onToggleEvent = React.useEffectEvent(onToggle);

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        getIsEditableTarget(event.target) ||
        !(event.ctrlKey || event.metaKey) ||
        !event.shiftKey ||
        event.key.toLowerCase() !== key
      ) {
        return;
      }
      event.preventDefault();
      onToggleEvent();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, key]);
};
