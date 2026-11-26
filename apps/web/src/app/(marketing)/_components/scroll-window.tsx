"use client";

import { noop } from "@tanstack/react-query";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

/**
 * A tile that closes like a window as the page scrolls: its top edge holds its place under the
 * header while the page moves up beneath it, and what it shows stays put on screen. Large screens
 * only, and never with reduced motion.
 */
export const ScrollWindow = ({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) => {
  const tileRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const { scrollY } = useScroll();
  const height = useMotionValue(0);
  const radius = useMotionValue("0px");
  const inset = useTransform(() => Math.min(Math.max(scrollY.get(), 0), height.get()));
  const clipPath = useMotionTemplate`inset(${inset}px 0px 0px 0px round ${radius})`;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- a ResizeObserver on the tile and the wide-screen media query's listener: the clip follows the height and corner radius the browser laid the tile out with
  useEffect(() => {
    const tile = tileRef.current;

    if (!tile || reducedMotion === true) {
      height.set(0);

      return noop;
    }

    const wide = window.matchMedia("(min-width: 64rem)");

    const measure = () => {
      height.set(wide.matches ? tile.offsetHeight : 0);
      radius.set(getComputedStyle(tile).borderTopLeftRadius);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(tile);
    wide.addEventListener("change", measure);

    return () => {
      observer.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, [height, radius, reducedMotion]);

  return (
    <motion.div ref={tileRef} style={{ clipPath }} className={className}>
      <motion.div style={{ y: inset }} className="absolute inset-0">
        {children}
      </motion.div>
    </motion.div>
  );
};
