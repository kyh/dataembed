"use client";

import { useEffect, useEffectEvent } from "react";

import { getShortcut } from "../lib/shortcut";

const getIsTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement);

/**
 * `shortcut`, exactly as `getShortcut` spells it, anywhere on the page calls `onPress` while
 * `enabled`; from a text field only with `inTextFields`, so typing there never fires it.
 */
export const useShortcut = (
  shortcut: string,
  enabled: boolean,
  onPress: () => void,
  { inTextFields = false } = {},
): void => {
  const press = useEffectEvent(onPress);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (getShortcut(event) === shortcut && (inTextFields || !getIsTextField(event.target))) {
        event.preventDefault();
        press();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, inTextFields, shortcut]);
};
