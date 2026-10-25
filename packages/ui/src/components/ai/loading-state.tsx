"use client";

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { cn } from "cn";

import { ShimmerText } from "@repo/ui/components/ai/shimmer-text";

/**
 * A pixel-grid loader for long-running agent work, after Beautiful UI's LoadingState: a 3×3
 * grid whose cells pulse in a pattern, a shimmering label and a live elapsed timer. Under
 * reduced motion the grid holds still and the label stops shimmering; the timer keeps ticking.
 */

export type LoadingStateVariant = "drive" | "dots" | "orbit";

interface Cell {
  /** Delay before the cell's pulse starts, ms; null for a cell that never lights. */
  delay: number | null;
  id: string;
}

const CELL_IDS = ["a", "b", "c", "d", "e", "f", "g", "h", "i"] as const;

/** A chevron wavefront moving right: each column lights 90 ms after the one before. */
const chevronCells: Cell[] = CELL_IDS.map((id, index) => {
  const row = Math.floor(index / 3);
  const column = index % 3;
  return { delay: (column + Math.abs(row - 1)) * 90, id };
});

/** A comet lapping the grid's perimeter; the center stays dark. */
const ORBIT_ORDER = [0, 1, 2, 5, 8, 7, 6, 3];
const orbitCells: Cell[] = CELL_IDS.map((id, index) => {
  const step = ORBIT_ORDER.indexOf(index);
  return { delay: step === -1 ? null : step * 110, id };
});

const PATTERNS: Record<LoadingStateVariant, { cells: Cell[]; durationMs: number; round: boolean }> =
  {
    dots: { cells: chevronCells, durationMs: 650, round: true },
    drive: { cells: chevronCells, durationMs: 650, round: false },
    orbit: { cells: orbitCells, durationMs: 950, round: false },
  };

const cellStyle = (cell: Cell, durationMs: number): CSSProperties =>
  cell.delay === null
    ? { opacity: 0.07 }
    : { animationDelay: `${cell.delay}ms`, animationDuration: `${durationMs}ms`, opacity: 0.15 };

export const LoaderGrid = ({
  className,
  variant = "drive",
}: {
  className?: string;
  variant?: LoadingStateVariant;
}) => {
  const { cells, durationMs, round } = PATTERNS[variant];
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 grid-cols-[repeat(3,4px)] gap-[1.5px]", className)}
    >
      {cells.map((cell) => (
        <span
          key={cell.id}
          className={cn(
            "size-1 bg-foreground motion-reduce:animate-none",
            round ? "rounded-full" : "rounded-[1px]",
            cell.delay !== null && "animate-ai-pixel",
          )}
          style={cellStyle(cell, durationMs)}
        />
      ))}
    </span>
  );
};

/** `1.2s`, then `1m 4.0s` past a minute. */
export const formatElapsed = (milliseconds: number) => {
  const seconds = Math.max(0, milliseconds) / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  return `${Math.floor(seconds / 60)}m ${(seconds % 60).toFixed(1)}s`;
};

const TICK_MS = 100;

/** Milliseconds since `startedAt` (or since mount), refreshed every tenth of a second. */
const useElapsed = (startedAt: number | undefined) => {
  const [clock, setClock] = useState(() => {
    const mountedAt = Date.now();
    return { mountedAt, now: mountedAt };
  });
  useEffect(() => {
    const timer = setInterval(
      () => setClock((previous) => ({ ...previous, now: Date.now() })),
      TICK_MS,
    );
    return () => clearInterval(timer);
  }, []);
  return clock.now - (startedAt ?? clock.mountedAt);
};

interface LoadingStateProps {
  className?: string;
  /** What is happening, in a few words ("Thinking", "Searching records"). */
  label?: string;
  /** Epoch ms the work started, so the timer survives remounts; defaults to mount time. */
  startedAt?: number;
  variant?: LoadingStateVariant;
}

export const LoadingState = ({
  className,
  label = "Working",
  startedAt,
  variant = "drive",
}: LoadingStateProps) => {
  const elapsed = useElapsed(startedAt);
  return (
    <output
      data-slot="loading-state"
      className={cn("flex w-fit items-center gap-2.5 text-muted-foreground", className)}
    >
      <LoaderGrid variant={variant} />
      <ShimmerText className="text-[13px] font-medium">{label}</ShimmerText>
      <span className="font-mono text-xs text-muted-foreground/70 tabular-nums">
        {formatElapsed(elapsed)}
      </span>
    </output>
  );
};
