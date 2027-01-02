"use client";

import { formatCount, pluralNoun } from "@repo/contract/text";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Spinner } from "@repo/ui/components/spinner";
import { DownloadIcon, XIcon } from "lucide-react";

import type { ExportFormat } from "#/lib/export-rows.ts";
import { EXPORT_FORMATS, MAX_EXPORT_ROWS } from "#/lib/export-rows.ts";

interface ExportMenuProps {
  disabled?: boolean;
  /** Stops the export under way; without it, an export can't be stopped. */
  onCancel?: () => void;
  onExport: (format: ExportFormat) => void;
  /** The rows read so far while an export runs; null when none does. */
  progress: number | null;
}

/** Export as CSV, JSON or Markdown (at most `MAX_EXPORT_ROWS` rows); while one runs, its progress. */
export const ExportMenu = ({ disabled, onCancel, onExport, progress }: ExportMenuProps) =>
  progress === null ? (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" disabled={disabled} />}>
        <DownloadIcon data-icon="inline-start" />
        <span className="max-sm:sr-only">Export</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {EXPORT_FORMATS.map(({ format, label }) => (
          <DropdownMenuItem
            key={format}
            onClick={() => {
              onExport(format);
            }}
          >
            {label}
          </DropdownMenuItem>
        ))}
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          Up to {formatCount(MAX_EXPORT_ROWS)} rows
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : (
    <output className="flex h-9 items-center gap-1.5 text-sm text-muted-foreground">
      <Spinner className="size-4" />
      Exporting {formatCount(progress)} {pluralNoun(progress, "row")}…
      {onCancel ? (
        <Button variant="ghost" size="icon-sm" aria-label="Stop the export" onClick={onCancel}>
          <XIcon />
        </Button>
      ) : null}
    </output>
  );
