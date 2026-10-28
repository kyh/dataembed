"use client";

import { useEffect, useState } from "react";
import { cn } from "cn";

import { ShimmerText } from "@repo/ui/components/ai/shimmer-text";

/**
 * A pixel-grid loader for long-running agent work, after Beautiful UI's LoadingState: a 3×3
 * grid whose cells pulse in a chevron moving right, a shimmering label and a live elapsed
 * timer. Only the label is announced; the timer is hidden from assistive tech. Under reduced
 * motion the grid holds still and the label stops shimmering; the timer keeps ticking.
 */

/** Each column lights 90 ms after the one before, the middle row leading. */
const CELLS = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id, index) => ({
  id,
  style: { animationDelay: `${((index % 3) + Math.abs(Math.floor(index / 3) - 1)) * 90}ms` },
}));

export const LoaderGrid = ({ className }: { className?: string }) => (
  <span
    aria-hidden="true"
    className={cn("grid shrink-0 grid-cols-[repeat(3,4px)] gap-[1.5px]", className)}
  >
    {CELLS.map((cell) => (
      <span
        key={cell.id}
        className="size-1 animate-ai-pixel rounded-[1px] bg-foreground opacity-15 motion-reduce:animate-none"
        style={cell.style}
      />
    ))}
  </span>
);

/** `1.2s`, then `1m 4.0s` past a minute. */
const formatElapsed = (milliseconds: number) => {
  const seconds = Math.max(0, milliseconds) / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  return `${Math.floor(seconds / 60)}m ${(seconds % 60).toFixed(1)}s`;
};

const TICK_MS = 100;

/** Time since mount, refreshed every tenth of a second; its own component so only it re-renders. */
const Elapsed = () => {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - startedAt), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <span aria-hidden="true" className="font-mono text-xs text-muted-foreground/70 tabular-nums">
      {formatElapsed(elapsed)}
    </span>
  );
};

interface LoadingStateProps {
  className?: string;
  /** What is happening, in a few words ("Thinking", "Searching records"). */
  label: string;
}

export const LoadingState = ({ className, label }: LoadingStateProps) => (
  <output
    data-slot="loading-state"
    className={cn("flex w-fit items-center gap-2.5 text-muted-foreground", className)}
  >
    <LoaderGrid />
    <ShimmerText className="text-[13px] font-medium">{label}</ShimmerText>
    <Elapsed />
  </output>
);
