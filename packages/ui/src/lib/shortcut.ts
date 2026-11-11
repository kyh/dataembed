import { useEffect, useEffectEvent } from "react";

/** A key with its modifiers, e.g. `mod+shift+z`, `shift+Enter`, `Delete`; `mod` is ⌘ or Ctrl. */
export const getShortcut = (
  event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "key" | "metaKey" | "shiftKey">,
): string => {
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) {
    parts.push("mod");
  }
  if (event.altKey) {
    parts.push("alt");
  }
  if (event.shiftKey) {
    parts.push("shift");
  }
  parts.push(event.key.length === 1 ? event.key.toLowerCase() : event.key);
  return parts.join("+");
};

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
