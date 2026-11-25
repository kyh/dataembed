"use client";

import { createContext } from "react";

/**
 * Whether what renders here sits in the rail, the window's left column of buttons: the host's
 * links and the user menu draw as icons there, each named by a tooltip.
 */
export const RailContext = createContext(false);
