"use client";

import { useMemo } from "react";

import { stackDots } from "../../lib/dot-stack.ts";
import type { DotFieldProps, RecordDot } from "./dot-field.tsx";
import { DotField } from "./dot-field.tsx";

/** A record on its day, `YYYY-MM-DD`. */
export type TimelineDot = RecordDot & { day: string };

const AXIS = 28;
const TOP = 16;
const DOT_FILL = 0.43;
const LABEL_HALF = 30;

const anchorOf = (x: number, width: number) => {
  if (x < LABEL_HALF) {
    return "start";
  }

  return x > width - LABEL_HALF ? "end" : "middle";
};

/** Records as dots stacked over time, in the order given, with today marked where the axis has it. */
export const DotTimeline = ({
  dots,
  today,
  ...field
}: DotFieldProps & { dots: readonly TimelineDot[]; today: string }) => {
  const { height, width } = field;
  const floor = Math.max(1, height - AXIS);

  const stack = useMemo(
    () =>
      stackDots(
        dots.map(({ day }) => day),
        { height: floor - TOP, width },
      ),
    [dots, floor, width],
  );

  const placed = useMemo(
    () =>
      stack === null
        ? []
        : dots.flatMap((dot, index) => {
            const spot = stack.dots[index];

            return spot === undefined
              ? []
              : [{ ...dot, r: stack.size * DOT_FILL, x: spot.x, y: spot.y + TOP }];
          }),
    [dots, stack],
  );

  const now = stack?.xOf(today) ?? null;

  return (
    <DotField {...field} dots={placed}>
      <line x1={0} x2={width} y1={floor} y2={floor} className="stroke-border" />
      {stack?.ticks.map(({ label, x }) => (
        <text key={x} x={x} y={height - 8} className="fill-muted-foreground text-xs tabular-nums">
          {label}
        </text>
      ))}
      {now === null ? null : (
        <g>
          <line
            x1={now}
            x2={now}
            y1={12}
            y2={floor}
            strokeDasharray="2 3"
            className="stroke-muted-foreground/60"
          />
          <text
            x={now}
            y={8}
            textAnchor={anchorOf(now, width)}
            className="fill-muted-foreground text-2xs"
          >
            Today
          </text>
        </g>
      )}
    </DotField>
  );
};
