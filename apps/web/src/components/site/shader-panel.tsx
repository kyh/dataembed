import { cn } from "cn";
import type { ReactNode } from "react";

import { PaintShader } from "./paint-shader.tsx";

/** A muted panel painted by the shader, its children centered on top. */
export const ShaderPanel = ({
  seed,
  className,
  children,
}: {
  seed: number;
  className?: string;
  children: ReactNode;
}) => (
  <div
    className={cn(
      "bg-muted relative flex items-center justify-center overflow-hidden rounded-xl p-6",
      className,
    )}
  >
    <PaintShader seed={seed} className="absolute inset-0 size-full" />
    {children}
  </div>
);
