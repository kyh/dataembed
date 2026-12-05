"use client";

import { noop } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { desktopBridge } from "#/lib/desktop-bridge.ts";

const subscribe = () => noop;

/** The Mac app, or null in a browser tab, for render: null on the server and while hydrating. */
export const useDesktopBridge = () => useSyncExternalStore(subscribe, desktopBridge, () => null);
