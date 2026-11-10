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

import type { DataGridFeatures } from "../../lib/data-grid-features";

interface DataGridPasteDialogProps<TData extends RowData> {
  table: Table<DataGridFeatures, TData>;
}

const RADIO_CLASS_NAME =
  "relative mt-0.5 size-4 shrink-0 appearance-none rounded-full border border-input bg-background shadow-xs outline-none checked:before:absolute checked:before:inset-s-1/2 checked:before:top-1/2 checked:before:size-2 checked:before:-translate-x-1/2 checked:before:-translate-y-1/2 checked:before:rounded-full checked:before:bg-primary checked:before:content-[''] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30";

const PasteDialog = <TData extends RowData>({
  rowsNeeded,
  table,
}: DataGridPasteDialogProps<TData> & { rowsNeeded: number }) => {
  const id = React.useId();
  const expandRef = React.useRef<HTMLInputElement>(null);
  const rows = pluralize(rowsNeeded, "row");

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        table.resetPasteDialog(true);
      }
    },
    [table],
  );

  const onContinue = React.useCallback(() => {
    void table.pasteCells({ expandRows: expandRef.current?.checked ?? false });
  }, [table]);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent data-grid-popover="">
        <DialogHeader>
          <DialogTitle>Add more rows?</DialogTitle>
          <DialogDescription>
            Pasting everything from your clipboard needs <strong>{rows}</strong> more.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 py-1">
          <div className="flex items-start gap-3">
            <input
              ref={expandRef}
              id={`${id}-expand`}
              aria-describedby={`${id}-expand-description`}
              type="radio"
              name={`${id}-rows`}
              value="expand"
              defaultChecked
              className={RADIO_CLASS_NAME}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-expand`} className="text-sm leading-none font-medium">
                Create new rows
              </label>
              <p id={`${id}-expand-description`} className="text-sm text-muted-foreground">
                Add {rows} and paste all data
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <input
              id={`${id}-keep`}
              aria-describedby={`${id}-keep-description`}
              type="radio"
              name={`${id}-rows`}
              value="keep"
              className={RADIO_CLASS_NAME}
            />
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-keep`} className="text-sm leading-none font-medium">
                Keep current rows
              </label>
              <p id={`${id}-keep-description`} className="text-sm text-muted-foreground">
                Paste only what fits in the existing rows
              </p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => table.resetPasteDialog(true)}>
            Cancel
          </Button>
          <Subscribe source={table.atoms.rowAdd}>
            {(rowAdd) => (
              <Button loading={rowAdd.kind === "adding"} onClick={onContinue}>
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
}: DataGridPasteDialogProps<TData>) => (
  <Subscribe source={table.atoms.pasteDialog}>
    {(pasteDialog) =>
      pasteDialog.open ? <PasteDialog table={table} rowsNeeded={pasteDialog.rowsNeeded} /> : null
    }
  </Subscribe>
);
