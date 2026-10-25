"use client";

import { useCallback, useSyncExternalStore } from "react";
import { z } from "zod";

import { DARK_MEDIA_QUERY, THEME_STORAGE_KEY } from "./theme-script";

const CHANGE_EVENT = "dataembed-theme-change";

export const themeSchema = z.enum(["light", "dark", "system"]);
export type Theme = z.infer<typeof themeSchema>;

const readStoredTheme = (): Theme => {
  try {
    const parsed = themeSchema.safeParse(window.localStorage.getItem(THEME_STORAGE_KEY));
    return parsed.success ? parsed.data : "system";
  } catch {
    return "system";
  }
};

const prefersDark = () => window.matchMedia(DARK_MEDIA_QUERY).matches;

const applyTheme = (theme: Theme) => {
  const dark = theme === "dark" || (theme === "system" && prefersDark());
  document.documentElement.classList.toggle("dark", dark);
};

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia(DARK_MEDIA_QUERY);
  const onSystemChange = () => {
    if (readStoredTheme() === "system") {
      applyTheme("system");
    }
    onChange();
  };
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  media.addEventListener("change", onSystemChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
    media.removeEventListener("change", onSystemChange);
  };
};

const serverTheme = (): Theme => "system";

/** The viewer's theme choice (persisted per browser) and the palette it resolves to. */
export const useTheme = () => {
  const theme = useSyncExternalStore(subscribe, readStoredTheme, serverTheme);
  const resolved = useSyncExternalStore<"dark" | "light">(
    subscribe,
    () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
    () => "dark",
  );

  const setTheme = useCallback((next: Theme) => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this page only.
    }
    applyTheme(next);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);

  return { resolved, setTheme, theme };
};
