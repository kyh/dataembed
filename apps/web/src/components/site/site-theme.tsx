"use client";

import { cn } from "cn";
import type { ReactNode } from "react";

const SITE_CLASSES = ["site", "light"] as const;

const wearSiteTheme = (element: HTMLDivElement) => {
  element.classList.add(...SITE_CLASSES);

  return () => {
    element.classList.remove(...SITE_CLASSES);
  };
};

/**
 * The site's look, whatever the app's theme: the light palette (`light`) with `dark:` switched off
 * (`site`, in globals.css). Around the marketing pages, not-found and error. Next keeps a page
 * someone left in the document, hidden, so the ref takes the classes off while it is: the root's
 * `:has(.light)` would otherwise turn the page they went to light.
 */
export const SiteTheme = ({
  className,
  children,
  framed = false,
}: {
  className?: string;
  children: ReactNode;
  /** One panel, filling the window but for an edge of the page. */
  framed?: boolean;
}) => (
  <div
    ref={wearSiteTheme}
    className={cn(
      ...SITE_CLASSES,
      "bg-background text-foreground font-sans",
      framed && "h-svh p-3",
      className,
    )}
  >
    {children}
  </div>
);
