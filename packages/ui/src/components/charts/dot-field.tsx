/* oxlint-disable jsx-a11y/prefer-tag-over-role -- the dots are drawn in SVG, where no HTML list can go */
"use client";

import { cn } from "cn";
import { memo, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";

import { dotForKey, nearestDot } from "../../lib/nearest-dot.ts";

/** A record as a dot: what it's called, its color, and the legend entry it belongs to. */
export interface RecordDot {
  fill: string;
  group: string;
  id: string;
  label: string;
}

interface DotRow {
  label: string;
  value: string;
}

export interface DotFieldProps {
  ariaLabel: string;
  /** What a dot's card says under its name. */
  describe: (id: string) => readonly DotRow[];
  height: number;
  /** The legend entry to pick out; null: none, every dot shows in full. */
  lit: string | null;
  onOpen: (id: string) => void;
  width: number;
}

type FieldDot = RecordDot & { r: number; x: number; y: number };

const DotsBody = ({
  dots,
  lit,
  name,
}: Pick<DotFieldProps, "lit"> & { dots: readonly FieldDot[]; name: string }) =>
  dots.map((dot) => (
    <circle
      key={dot.id}
      id={`${name}-${dot.id}`}
      role="option"
      aria-label={dot.label}
      aria-selected={false}
      cx={dot.x}
      cy={dot.y}
      r={dot.r}
      fill={dot.fill}
      className={cn(
        "stroke-background transition-opacity duration-160",
        lit !== null && lit !== dot.group ? "opacity-10" : "opacity-90",
      )}
    />
  ));

const Dots = memo(DotsBody);

const CARD_WIDTH = 248;

/**
 * Dots over whatever `children` draws: the one the pointer or the arrow keys are on shows a card,
 * and a click or Enter opens it; a finger's first tap shows the card, its second opens it. Later dots draw on top.
 */
export const DotField = ({
  ariaLabel,
  children,
  describe,
  dots,
  height,
  lit,
  onOpen,
  width,
}: DotFieldProps & { children?: ReactNode; dots: readonly FieldDot[] }) => {
  const name = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const pressedRef = useRef<string | null>(null);

  const reachable = useMemo(
    () =>
      dots
        .filter((dot) => lit === null || dot.group === lit)
        .toSorted((a, b) => a.x - b.x || b.y - a.y),
    [dots, lit],
  );

  const active = reachable.find((dot) => dot.id === activeId) ?? null;

  const dotAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();

    return nearestDot(reachable, event.clientX - box.left, event.clientY - box.top);
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === "Enter" && active) {
      onOpen(active.id);

      return;
    }

    const next = dotForKey(reachable, active, event.key);

    if (next !== null) {
      event.preventDefault();
      setActiveId(next.id);
    }
  };

  return (
    <div className="relative" style={{ height, width }}>
      <svg
        role="listbox"
        tabIndex={0}
        aria-label={ariaLabel}
        aria-activedescendant={active ? `${name}-${active.id}` : undefined}
        width={width}
        height={height}
        className={cn(
          "block touch-manipulation rounded-card outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
          active && "cursor-pointer",
        )}
        onBlur={() => {
          setActiveId(null);
        }}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          const id = dotAt(event)?.id ?? null;
          pressedRef.current = event.pointerType === "touch" && id !== activeId ? null : id;
          setActiveId(id);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") {
            setActiveId(null);
          }
        }}
        onPointerMove={(event) => {
          setActiveId(dotAt(event)?.id ?? null);
        }}
        onPointerUp={(event) => {
          const dot = dotAt(event);

          if (dot && event.button === 0 && dot.id === pressedRef.current) {
            onOpen(dot.id);
          }
        }}
      >
        {children}
        <Dots dots={dots} lit={lit} name={name} />
        {active ? (
          <circle
            cx={active.x}
            cy={active.y}
            r={active.r + 2.5}
            fill="none"
            strokeWidth={1.5}
            className="pointer-events-none stroke-foreground"
          />
        ) : null}
      </svg>
      {active ? (
        <div
          className="pointer-events-none absolute z-10 rounded-lg bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-pop"
          style={{
            left: Math.max(0, Math.min(width - CARD_WIDTH, active.x - CARD_WIDTH / 2)),
            width: CARD_WIDTH,
            ...(active.y > height / 2
              ? { bottom: height - active.y + active.r + 10 }
              : { top: active.y + active.r + 10 }),
          }}
        >
          <p className="line-clamp-2 font-medium">{active.label}</p>
          <dl className="mt-1 space-y-0.5">
            {describe(active.id).map((row) => (
              <div key={row.label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className="truncate tabular-nums">{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
};
