"use client";

import { CircleAlertIcon, ClockIcon, LoaderCircleIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { CellMeta, JsonValue } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";

const STATUS_VIEW = {
  failed: { icon: CircleAlertIcon, label: "Failed", tone: "text-destructive" },
  queued: { icon: ClockIcon, label: "Queued", tone: "text-muted-foreground" },
  running: { icon: LoaderCircleIcon, label: "Running…", tone: "text-muted-foreground" },
} as const;

/**
 * A value stored in dataembed with its status, for a type that ships no cell of its own (or one
 * this build lacks): queued, running or failed (its error on hover), else the value's text.
 */
export const GenericOverlayValue = ({
  meta,
  value,
}: {
  meta: CellMeta | null;
  value: JsonValue | undefined;
}) => {
  const status = meta?.status ?? "idle";
  if (status === "queued" || status === "running" || status === "failed") {
    const view = STATUS_VIEW[status];
    const content = (
      <span className={`flex min-w-0 items-center gap-1.5 ${view.tone}`}>
        <view.icon className={`size-3.5 shrink-0 ${status === "running" ? "animate-spin" : ""}`} />
        <span className="truncate">{view.label}</span>
      </span>
    );
    return status === "failed" && meta?.error ? (
      <Tooltip>
        <TooltipTrigger render={content} />
        <TooltipContent>{meta.error}</TooltipContent>
      </Tooltip>
    ) : (
      content
    );
  }
  const text = valueText(value);
  return text === "" ? null : <span className="truncate">{text}</span>;
};
