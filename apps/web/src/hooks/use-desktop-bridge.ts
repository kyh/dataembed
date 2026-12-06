"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";

import { desktopBridge } from "#/lib/desktop-bridge.ts";

/** The Mac app, or null in a browser tab, for render: null on the server and while hydrating. */
export const useDesktopBridge = () => (useIsHydrated() ? desktopBridge() : null);
