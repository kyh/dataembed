import { cn } from "cn";
import type { ReactNode } from "react";

import { PaintShader } from "./paint-shader.tsx";

const BLEEDS = {
  bottom: "p-6 pb-0 sm:px-8 sm:pt-8",
  corner: "pt-6 pl-6",
  none: "p-6",
} as const;

/** A muted panel painted by the shader, its children centered on top. */
export const ShaderPanel = ({
  seed,
  bleed = "none",
  className,
  children,
  corners = "default",
}: {
  seed: number;
  /** Which edges what's inside runs off: none, the bottom, or the bottom and the right. */
  bleed?: keyof typeof BLEEDS;
  className?: string;
  children: ReactNode;
  /** `inner` for a panel inside another's padding, whose corners it follows. */
  corners?: "default" | "inner";
}) => (
  <div
    className={cn(
      "bg-muted relative flex items-center justify-center overflow-hidden",
      corners === "inner" ? "rounded-lg" : "rounded-xl",
      BLEEDS[bleed],
      className,
    )}
  >
    <PaintShader seed={seed} className="absolute inset-0 size-full" />
    {children}
  </div>
);
