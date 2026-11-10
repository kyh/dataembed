"use client";

import { pluralize } from "@repo/contract/text";
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { PasteChoice, PasteState } from "../../lib/data-grid-types";

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;

interface PasteDialogProps<TData extends RowData> {
  paste: Exclude<PasteState, { status: "idle" }>;
  table: GridTable<TData>;
}

const getAddRowsDescription = ({ rowsNeeded, rowsToAdd }: PasteDialogProps<RowData>["paste"]) =>
  rowsToAdd < rowsNeeded
    ? `Add ${pluralize(rowsToAdd, "row")}, the most one paste adds; ${pluralize(rowsNeeded - rowsToAdd, "row")} won't fit`
    : `Add ${pluralize(rowsToAdd, "row")} and paste all data`;

/**
 * Stays mounted while it adds the rows: Continue spins and the choice locks until they load. The
 * grid runs one row add at a time, so adding rows also spins while another add runs.
 */
const PasteDialog = <TData extends RowData>({ paste, table }: PasteDialogProps<TData>) => {
  const id = React.useId();
  const [choice, setChoice] = React.useState<PasteChoice>("add-rows");
  const isAdding = paste.status === "adding-rows";

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        table.cancelPaste();
      }
    },
    [table],
  );

  const options = [
    { description: getAddRowsDescription(paste), label: "Create new rows", value: "add-rows" },
    {
      description: "Paste only what fits in the existing rows",
      label: "Keep current rows",
      value: "keep-rows",
    },
  ] satisfies { description: string; label: string; value: PasteChoice }[];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent data-grid-popover="">
        <DialogHeader>
          <DialogTitle>Add more rows?</DialogTitle>
          <DialogDescription>
            Pasting everything from your clipboard needs{" "}
            <strong>{pluralize(paste.rowsNeeded, "row")}</strong> more.
          </DialogDescription>
        </DialogHeader>
        <RadioGroup<PasteChoice>
          value={choice}
          onValueChange={setChoice}
          disabled={isAdding}
          className="gap-3 py-1"
        >
          {options.map((option) => (
            <div key={option.value} className="flex items-start gap-3">
              <RadioGroupItem
                id={`${id}-${option.value}`}
                value={option.value}
                aria-describedby={`${id}-${option.value}-description`}
                className="mt-0.5"
              />
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${id}-${option.value}`}
                  className="text-sm leading-none font-medium"
                >
                  {option.label}
                </label>
                <p
                  id={`${id}-${option.value}-description`}
                  className="text-sm text-muted-foreground"
                >
                  {option.description}
                </p>
              </div>
            </div>
          ))}
        </RadioGroup>
        <DialogFooter>
          <Button variant="outline" onClick={() => table.cancelPaste()}>
            Cancel
          </Button>
          <Subscribe source={table.atoms.rowAdd}>
            {(rowAdd) => (
              <Button
                loading={isAdding || (choice === "add-rows" && rowAdd.kind === "adding")}
                onClick={() => {
                  void table.confirmPaste(choice);
                }}
              >
                Continue
              </Button>
            )}
          </Subscribe>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Asks whether to add rows when a paste is taller than the rows below the focused cell. */
export const DataGridPasteDialog = <TData extends RowData>({
  table,
}: {
  table: GridTable<TData>;
}) => (
  <Subscribe source={table.atoms.paste}>
    {(paste) => (paste.status === "idle" ? null : <PasteDialog paste={paste} table={table} />)}
  </Subscribe>
);
