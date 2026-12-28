"use client";

import { buttonVariants } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { Spinner } from "@repo/ui/components/spinner";
import { useMutation } from "@tanstack/react-query";
import { UploadIcon } from "lucide-react";

import type { CsvTable } from "./parse-csv.ts";
import { readCsvFile } from "./parse-csv.ts";

/** A picked CSV file: its name and what it holds. */
export interface CsvFile {
  name: string;
  table: CsvTable;
}

/**
 * "Choose a CSV file", read in the browser; what is wrong with a file shows under it. Picking
 * waits while a file is read, and a read that lands after unmount picks nothing.
 */
export const CsvFileInput = ({
  disabled = false,
  label = "Choose a CSV file",
  onPicked,
}: {
  disabled?: boolean;
  label?: string;
  onPicked: (file: CsvFile) => void;
}) => {
  const read = useMutation({ gcTime: 0, meta: { errorToast: false }, mutationFn: readCsvFile });
  const blocked = disabled || read.isPending;

  return (
    <div className="grid justify-items-start gap-2">
      <label
        className={buttonVariants({ variant: "secondary" })}
        data-disabled={blocked ? "" : undefined}
      >
        {read.isPending ? <Spinner /> : <UploadIcon />}
        {read.isPending ? "Reading…" : label}
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          disabled={blocked}
          onChange={(event) => {
            const [file] = event.currentTarget.files ?? [];
            event.currentTarget.value = "";

            if (file) {
              read.mutate(file, {
                onSuccess: (table) => {
                  onPicked({ name: file.name, table });
                },
              });
            }
          }}
        />
      </label>
      {read.error ? <FieldError>{read.error.message}</FieldError> : null}
    </div>
  );
};
