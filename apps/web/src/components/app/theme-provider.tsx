"use client";

import type { ReactNode } from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";

/** Saved choices live under this key: changing it sends everyone back to System. */
const STORAGE_KEY = "dataembed-theme";

/**
 * The viewer's theme, as the `dark` or `light` class on <html>. Mounted once, at the root: a
 * provider nested under it (fumadocs') defers to it, its own options ignored.
 */
export const ThemeProvider = ({ children }: { children: ReactNode }) => (
  <NextThemesProvider
    attribute="class"
    defaultTheme="system"
    enableSystem
    disableTransitionOnChange
    storageKey={STORAGE_KEY}
  >
    {children}
  </NextThemesProvider>
);
