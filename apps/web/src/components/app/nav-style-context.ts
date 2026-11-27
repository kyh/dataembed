"use client";

import { createContext } from "react";

/**
 * How the host's links and the user menu draw where they render: a sidebar's list rows, the rail's
 * icons (each named by a tooltip), or the tabs across the top of the `tabs` frame.
 */
export const NavStyleContext = createContext<"list" | "rail" | "tab">("list");
