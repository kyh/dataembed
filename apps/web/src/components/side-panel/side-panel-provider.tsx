"use client";

import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useIsDesktop } from "@/hooks/use-is-desktop";

import { SIDE_PANEL_COOKIE } from "./side-panel-cookie";

const SIDE_PANEL_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const saveDocked = async (docked: boolean) => {
  if (!("cookieStore" in window)) {
    return;
  }

  await cookieStore
    .set({
      expires: Date.now() + SIDE_PANEL_COOKIE_MAX_AGE_MS,
      name: SIDE_PANEL_COOKIE,
      path: "/",
      sameSite: "lax",
      value: String(docked),
    })
    .catch(() => null);
};

export interface SidePanelState {
  isDesktop: boolean;
  /** Docked beside the page, from `md`. Kept across loads. */
  open: boolean;
  /** A sheet over the page, below `md`. For now only: reopened on load, it would cover the page. */
  openMobile: boolean;
  setOpen: (open: boolean) => void;
  setOpenMobile: (open: boolean) => void;
  /** Whichever of the two this screen shows. */
  toggle: () => void;
}

const SidePanelContext = createContext<SidePanelState | null>(null);

/** Null outside a workspace's shell, the only place with a side panel. */
export const useSidePanel = () => use(SidePanelContext);

/**
 * shadcn's SidebarProvider, for the side panel. `defaultOpen` is the cookie the request carried, so
 * the server renders the panel docked as the person left it, and hydration agrees.
 */
export const SidePanelProvider = ({
  children,
  defaultOpen,
}: {
  children: ReactNode;
  defaultOpen: boolean;
}) => {
  const isDesktop = useIsDesktop();
  const [docked, setDocked] = useState(defaultOpen);
  const [openMobile, setOpenMobile] = useState(false);

  const sidePanel = useMemo(() => {
    const setOpen = (next: boolean) => {
      setDocked(next);
      void saveDocked(next);
    };

    const toggle = () => {
      if (isDesktop) {
        setOpen(!docked);
      } else {
        setOpenMobile(!openMobile);
      }
    };

    return { isDesktop, open: docked, openMobile, setOpen, setOpenMobile, toggle };
  }, [isDesktop, docked, openMobile]);

  return <SidePanelContext value={sidePanel}>{children}</SidePanelContext>;
};
