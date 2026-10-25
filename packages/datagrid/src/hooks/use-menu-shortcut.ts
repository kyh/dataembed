import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import * as React from "react";

import { getIsEditableTarget } from "../lib/data-grid-dom";

/** Ctrl/Cmd+Shift+`key` (outside text fields) calls `onToggle`, while `enabled`. */
export const useMenuShortcut = (key: string, enabled: boolean, onToggle: () => void): void => {
  const onToggleRef = useValueAsRef(onToggle);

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
      onToggleRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, key, onToggleRef]);
};
