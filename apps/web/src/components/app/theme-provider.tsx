"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ReactNode } from "react";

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
