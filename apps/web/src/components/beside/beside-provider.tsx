"use client";

import { createContext, use, useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { isDesktopNow, useIsDesktop } from "#/hooks/use-is-desktop.ts";

import { BESIDE_COOKIE } from "./beside-cookie.ts";

const BESIDE_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const saveDocked = async (docked: boolean) => {
  if (!("cookieStore" in window)) {
    return;
  }

  await cookieStore
    .set({
      expires: Date.now() + BESIDE_COOKIE_MAX_AGE_MS,
      name: BESIDE_COOKIE,
      path: "/",
      sameSite: "lax",
      value: String(docked),
    })
    .catch(() => null);
};

export interface BesideState {
  /** Opens whichever the screen shows with `message` for the copilot; stable across renders. */
  ask: (message: string) => void;
  /** The last ask's message, until the panel closes; `asks` counts them, to mount the dock afresh. */
  asked: { asks: number; message: string | null };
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

const BesideContext = createContext<BesideState | null>(null);

/** Null outside a workspace's shell, the only place with a side panel. */
export const useBeside = () => use(BesideContext);

/**
 * shadcn's SidebarProvider, for the side panel. `defaultOpen` is the cookie the request carried, so
 * the server renders the panel docked as the person left it, and hydration agrees.
 */
export const BesideProvider = ({
  children,
  defaultOpen,
}: {
  children: ReactNode;
  defaultOpen: boolean;
}) => {
  const isDesktop = useIsDesktop();
  const [docked, setDocked] = useState(defaultOpen);
  const [openMobile, setOpenMobile] = useState(false);
  const [asked, setAsked] = useState<BesideState["asked"]>({ asks: 0, message: null });

  const ask = useCallback((message: string) => {
    setAsked((before) => ({ asks: before.asks + 1, message }));

    if (isDesktopNow()) {
      setDocked(true);
      void saveDocked(true);
    } else {
      setOpenMobile(true);
    }
  }, []);

  const beside = useMemo(() => {
    const dropAsked = (open: boolean) => {
      if (!open) {
        setAsked((before) => ({ ...before, message: null }));
      }
    };

    const setOpen = (next: boolean) => {
      setDocked(next);
      dropAsked(next);
      void saveDocked(next);
    };

    const setSheetOpen = (next: boolean) => {
      setOpenMobile(next);
      dropAsked(next);
    };

    const toggle = () => {
      if (isDesktop) {
        setOpen(!docked);
      } else {
        setSheetOpen(!openMobile);
      }
    };

    return {
      ask,
      asked,
      isDesktop,
      open: docked,
      openMobile,
      setOpen,
      setOpenMobile: setSheetOpen,
      toggle,
    } satisfies BesideState;
  }, [ask, asked, isDesktop, docked, openMobile]);

  return <BesideContext value={beside}>{children}</BesideContext>;
};
