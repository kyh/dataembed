"use client";

import { useEffect, useRef } from "react";

const SWEEP_MS = 1600;

/**
 * Text with a light sweeping across it, for work in progress. Animated with the Web Animations
 * API so it needs no global keyframes; holds still for people who prefer reduced motion.
 */
export const ShimmerText = ({ children }: { children: string }) => {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = ref.current;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation =
      element && !reduceMotion
        ? element.animate([{ backgroundPosition: "100% 0" }, { backgroundPosition: "-100% 0" }], {
            duration: SWEEP_MS,
            easing: "linear",
            iterations: Number.POSITIVE_INFINITY,
          })
        : null;
    return () => animation?.cancel();
  }, []);

  return (
    <span
      ref={ref}
      className="bg-[linear-gradient(90deg,var(--color-muted-foreground)_40%,var(--color-foreground)_50%,var(--color-muted-foreground)_60%)] bg-size-[200%_100%] bg-clip-text text-transparent"
    >
      {children}
    </span>
  );
};
