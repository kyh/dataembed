"use client";

import { useEffect, useEffectEvent } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";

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
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the window's keydown listener, while `enabled`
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

/** Whether `mod` is ⌘ here. The server can't tell, so it renders false until hydrated. */
export const useIsApplePlatform = (): boolean =>
  useIsHydrated() && /Mac|iPhone|iPad/u.test(navigator.userAgent);

/** How `mod+key` reads on this device: ⌘K on Apple's, Ctrl+K elsewhere (and on the server). */
export const useModKeyHint = (key: string): string =>
  `${useIsApplePlatform() ? "⌘" : "Ctrl+"}${key.toUpperCase()}`;
