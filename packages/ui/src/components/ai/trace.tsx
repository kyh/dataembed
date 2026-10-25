"use client";

import type { ComponentProps, ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { BanIcon, ChevronRightIcon, CircleAlertIcon, CircleDashedIcon } from "lucide-react";
import { cn } from "cn";

import { Spinner } from "@repo/ui/components/spinner";
import { ShimmerText } from "@repo/ui/components/ai/shimmer-text";

/**
 * A trace: one row per step an agent took (a tool call, a reasoning block, a plan step), with
 * its status. Rows are controlled — status comes from data, never from a timer — and a row with
 * detail expands to show it. Status reads as:
 * - `pending`: not started yet (dimmed, hollow circle);
 * - `running`: in progress (spinner, shimmering label);
 * - `done`: finished (the row's own icon);
 * - `error`: failed (red);
 * - `denied`: a person refused it (struck through).
 */
export type TraceStatus = "pending" | "running" | "done" | "error" | "denied";

export const Trace = ({ className, ...props }: ComponentProps<"div">) => (
  <div
    data-slot="trace"
    className={cn("flex w-full min-w-0 flex-col gap-1.5", className)}
    {...props}
  />
);

const StatusIcon = ({ icon, status }: { icon: ReactNode; status: TraceStatus }) => {
  if (status === "running") {
    return <Spinner className="size-3.5" />;
  }
  if (status === "error") {
    return <CircleAlertIcon />;
  }
  if (status === "denied") {
    return <BanIcon />;
  }
  if (status === "pending") {
    return <CircleDashedIcon />;
  }
  return icon;
};

interface TraceLineProps {
  description?: ReactNode;
  icon?: ReactNode;
  label: ReactNode;
  status: TraceStatus;
}

const TraceLine = ({ description, icon, label, status }: TraceLineProps) => (
  <span
    data-slot="trace-line"
    data-status={status}
    className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground data-[status=error]:text-destructive data-[status=pending]:opacity-60"
  >
    <span
      aria-hidden="true"
      className="flex size-4 shrink-0 items-center justify-center [&_svg:not([class*='size-'])]:size-3.5"
    >
      <StatusIcon icon={icon} status={status} />
    </span>
    {status === "running" ? (
      <ShimmerText className="min-w-0 truncate">{label}</ShimmerText>
    ) : (
      <span className={cn("min-w-0 truncate", status === "denied" && "line-through decoration-1")}>
        {label}
      </span>
    )}
    {description ? (
      <span className="shrink-0 text-xs text-muted-foreground/70 tabular-nums">{description}</span>
    ) : null}
  </span>
);

interface TraceItemProps extends TraceLineProps {
  /** Expandable detail (inputs, outputs, the error). Without it the row is static. */
  children?: ReactNode;
  className?: string;
  defaultOpen?: boolean;
}

/** One step. With `children`, the row is a toggle that reveals them. */
export const TraceItem = ({
  children,
  className,
  defaultOpen = false,
  description,
  icon,
  label,
  status,
}: TraceItemProps) => {
  const line = <TraceLine description={description} icon={icon} label={label} status={status} />;
  if (children === undefined || children === null || children === false) {
    return (
      <div data-slot="trace-item" className={cn("min-w-0", className)}>
        {line}
      </div>
    );
  }
  return (
    <Collapsible.Root
      data-slot="trace-item"
      defaultOpen={defaultOpen}
      className={cn("flex min-w-0 flex-col", className)}
    >
      <Collapsible.Trigger className="group/trace-trigger flex w-fit max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md text-left outline-none hover:[&_[data-slot=trace-line]]:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        {line}
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform group-aria-expanded/trace-trigger:rotate-90"
        />
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) min-w-0 overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
        <div className="mt-1.5 mb-1 ml-[7px] min-w-0 border-l pr-1 pl-4 text-xs leading-relaxed wrap-break-word text-muted-foreground">
          {children}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
};

/** Preformatted detail for a trace row: tool input or output as indented JSON. */
export const TraceCode = ({ className, ...props }: ComponentProps<"pre">) => (
  <pre
    data-slot="trace-code"
    className={cn(
      "max-h-48 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap",
      className,
    )}
    {...props}
  />
);
