import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * The site's look, whatever the app's theme: the light palette (`light`) with `dark:` switched off
 * (`site`, in globals.css). Around the marketing pages, not-found and error.
 */
export const SiteTheme = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn("site light bg-background text-foreground font-sans", className)}>
    {children}
  </div>
);
