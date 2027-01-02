"use client";

import { useHotkeys } from "@tanstack/react-hotkeys";
import type { UseHotkeyDefinition } from "@tanstack/react-hotkeys";
import type { RefObject } from "react";

/**
 * Keys that work a part of the page while focus is in it, or on nothing. They stay quiet while it's
 * elsewhere: in a dialog, a menu or the chat bar.
 */
export const useKeysWithin = (root: RefObject<HTMLElement | null>, keys: UseHotkeyDefinition[]) => {
  useHotkeys(keys, {
    enabled: () =>
      document.activeElement === document.body ||
      root.current?.contains(document.activeElement) === true,
  });
};
