"use client";

import { createContext } from "react";

/**
 * Closes the mobile navigation sheet after a link is followed. A context rather than a prop: the
 * sidebar's sections are rendered by the layout on the server, which can't hand them a callback,
 * and plugin UI's links (the host's `Link` and `NavLink`) read it where they render.
 */
export const SidebarNavigateContext = createContext<(() => void) | undefined>(undefined);
