"use client";

import type { ReactElement, SyntheticEvent } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { CheckIcon, CircleAlertIcon, ClockIcon, PlayIcon, RotateCwIcon, XIcon } from "lucide-react";
import { cn } from "cn";
import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import {
  formatDateForDisplay,
  formatNumberCellValue,
  formatPinnedDate,
  getNumberCellValue,
  getUrlHref,
  parseLocalDate,
} from "@repo/datagrid/lib/data-grid-values";
import type { FieldCellProps } from "@repo/plugin-sdk/contributions/field-type-app";
import { ShimmerText } from "@repo/ui/components/ai/shimmer-text";
import { Badge } from "@repo/ui/components/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { OutputType, Verdict } from "../config";
import { readConfigDraft, verdictSchema } from "../config";
import { ProvenancePopover, hasProvenance } from "./provenance-popover";

export const VERDICT_STYLES: Record<Verdict, { className: string; label: string }> = {
  match: { className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400", label: "Match" },
  no_match: { className: "bg-red-500/15 text-red-700 dark:text-red-400", label: "No match" },
  partial: { className: "bg-amber-500/15 text-amber-700 dark:text-amber-400", label: "Partial" },
  unknown: { className: "bg-muted text-muted-foreground", label: "Unknown" },
};

const stringSchema = z.string();
const booleanSchema = z.boolean();

const ICON_BUTTON_CLASS =
  "inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";

const stop = (event: SyntheticEvent) => event.stopPropagation();

const displayUrl = (url: string): string =>
  url.replace(/^https?:\/\/(?:www\.)?/u, "").replace(/\/$/u, "");

const dateText = (text: string, viewer: boolean): string => {
  if (parseLocalDate(text) === null) {
    return text;
  }
  return viewer ? formatDateForDisplay(text) : formatPinnedDate(`${text.slice(0, 10)}T00:00:00Z`);
};

/**
 * The stored value rendered for its output type; null when there is nothing to show. A number or
 * a date reads in en-US until hydrated (`viewer`), as the server rendered it.
 */
const renderValue = (
  outputType: OutputType,
  value: JsonValue,
  viewer: boolean,
): ReactElement | null => {
  switch (outputType) {
    case "verdict": {
      const verdict = verdictSchema.safeParse(value);
      if (!verdict.success) {
        return null;
      }
      const style = VERDICT_STYLES[verdict.data];
      return (
        <Badge variant="secondary" className={style.className}>
          {style.label}
        </Badge>
      );
    }
    case "checkbox": {
      const checked = booleanSchema.safeParse(value);
      if (!checked.success) {
        return null;
      }
      return checked.data ? (
        <CheckIcon className="size-4 text-foreground" aria-label="Yes" />
      ) : (
        <XIcon className="size-4 text-muted-foreground" aria-label="No" />
      );
    }
    case "number": {
      const number = getNumberCellValue(value);
      return number === null ? null : (
        <span className="truncate tabular-nums">
          {formatNumberCellValue(number, undefined, viewer ? undefined : "en-US")}
        </span>
      );
    }
    default: {
      const text = stringSchema.safeParse(value);
      if (!text.success || text.data.length === 0) {
        return null;
      }
      if (outputType === "url") {
        return (
          <a
            href={getUrlHref(text.data)}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate text-primary underline-offset-2 hover:underline"
            onClick={stop}
          >
            {displayUrl(text.data)}
          </a>
        );
      }
      if (outputType === "select") {
        return (
          <Badge variant="secondary" className="max-w-full">
            <span className="truncate">{text.data}</span>
          </Badge>
        );
      }
      return (
        <span className="truncate" title={text.data}>
          {outputType === "date" ? dateText(text.data, viewer) : text.data}
        </span>
      );
    }
  }
};

const RunButton = ({
  label,
  onRun,
  retry,
}: {
  label: string;
  onRun: () => void;
  retry: boolean;
}) => (
  <button
    type="button"
    aria-label={retry ? `Retry ${label}` : `Run ${label}`}
    className={cn(
      ICON_BUTTON_CLASS,
      !retry && "opacity-0 group-hover/ai-cell:opacity-100 focus-visible:opacity-100",
    )}
    onClick={(event) => {
      event.stopPropagation();
      onRun();
    }}
    onKeyDown={stop}
  >
    {retry ? (
      <RotateCwIcon className="size-3.5" aria-hidden />
    ) : (
      <PlayIcon className="size-3" aria-hidden />
    )}
  </button>
);

/**
 * Grid cell for `ai-enrich/ai`: idle "—" (with a run button on hover), queued, a shimmering
 * "Calculating…" while running, the value with its evidence once done, and the error with a
 * retry button when it failed.
 */
export const AiCell = ({ attribute, meta, onRun, value }: FieldCellProps) => {
  const viewer = useIsHydrated();
  const { outputType } = readConfigDraft(attribute.config.plugin ?? {});
  const status = meta?.status ?? "idle";
  const frame = "group/ai-cell flex h-full min-w-0 items-center gap-1.5";

  if (status === "queued") {
    return (
      <span className={cn(frame, "text-muted-foreground")}>
        <ClockIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate">Queued</span>
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className={frame} aria-busy="true">
        <ShimmerText>Calculating…</ShimmerText>
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className={frame}>
        <Tooltip>
          <TooltipTrigger
            className="inline-flex min-w-0 items-center gap-1 text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={stop}
          >
            <CircleAlertIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Failed</span>
          </TooltipTrigger>
          <TooltipContent>{meta?.error ?? "The model call failed."}</TooltipContent>
        </Tooltip>
        {onRun ? <RunButton label={attribute.label} onRun={onRun} retry /> : null}
      </span>
    );
  }

  const content = renderValue(outputType, value, viewer);
  const provenance = meta?.provenance ?? null;
  return (
    <span className={frame}>
      {content ?? (
        <span className="text-muted-foreground">{status === "done" ? "Not found" : "—"}</span>
      )}
      {hasProvenance(provenance) ? (
        <ProvenancePopover label={attribute.label} provenance={provenance} />
      ) : null}
      {onRun && content === null && status === "idle" ? (
        <RunButton label={attribute.label} onRun={onRun} retry={false} />
      ) : null}
    </span>
  );
};
