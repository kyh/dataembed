"use client";

import { createContext } from "react";

/**
 * The page's own surface in the shell: its card in the `sidebar` and `rail` frames, the content
 * column in `tabs`. What opens over the page and not over the window (a record's sheet) renders
 * into it. Null until the shell has mounted.
 */
export const PageSurfaceContext = createContext<HTMLElement | null>(null);
