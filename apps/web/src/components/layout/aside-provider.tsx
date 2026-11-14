"use client";

import { createContext, use, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { useIsDesktop } from "@/hooks/use-is-desktop";

import { ASIDE_COOKIE } from "./aside-cookie";

/** A week, as shadcn's sidebar keeps its own. */
const ASIDE_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Best effort, through the Cookie Store since lint bans `document.cookie`. A browser without it
 * (Safari before 18.4, Firefox before 140) loads every page with the panel closed.
 */
const saveDocked = async (docked: boolean) => {
  if (!("cookieStore" in window)) {
    return;
  }
  try {
    await cookieStore.set({
      expires: Date.now() + ASIDE_COOKIE_MAX_AGE_MS,
      name: ASIDE_COOKIE,
      path: "/",
      sameSite: "lax",
      value: String(docked),
    });
  } catch {
    // Not kept: the next load docks it as before.
  }
};

export interface Aside {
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

const AsideContext = createContext<Aside | null>(null);

/** Null outside a workspace's shell, the only frame with a side panel. */
export const useAside = () => use(AsideContext);

/**
 * shadcn's SidebarProvider, for the side panel. `defaultOpen` is the cookie the request carried, so
 * the server renders the panel docked as the person left it, and hydration agrees.
 */
export const AsideProvider = ({
  children,
  defaultOpen,
}: {
  children: ReactNode;
  defaultOpen: boolean;
}) => {
  const isDesktop = useIsDesktop();
  const [docked, setDocked] = useState(defaultOpen);
  const [openMobile, setOpenMobile] = useState(false);
  const aside = useMemo((): Aside => {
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
  return <AsideContext value={aside}>{children}</AsideContext>;
};
