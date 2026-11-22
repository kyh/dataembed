import { cn } from "cn";
import { Geist } from "next/font/google";
import type { ReactNode } from "react";

const geist = Geist({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-sans",
});

/**
 * The site's look, whatever the app's theme: its light palette (`.site` in globals.css) and Geist.
 * Around the marketing pages, not-found and error.
 */
export const SiteTheme = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn("site bg-background text-foreground font-sans", geist.variable, className)}>
    {children}
  </div>
);
