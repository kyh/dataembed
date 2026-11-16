"use client";

import { useState } from "react";
import { UploadIcon } from "lucide-react";
import { buttonVariants } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";

import type { CsvTable } from "./parse-csv";
import { readCsvFile } from "./parse-csv";

/** A picked CSV file: its name and what it holds. */
export interface CsvFile {
  name: string;
  table: CsvTable;
}

/** "Choose a CSV file", read in the browser; what is wrong with a file shows under it. */
export const CsvFileInput = ({
  disabled = false,
  label = "Choose a CSV file",
  onPicked,
}: {
  disabled?: boolean;
  label?: string;
  onPicked: (file: CsvFile) => void;
}) => {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid justify-items-start gap-2">
      <label
        className={buttonVariants({ variant: "outline" })}
        data-disabled={disabled ? "" : undefined}
      >
        <UploadIcon />
        {label}
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          disabled={disabled}
          onChange={async (event) => {
            const [file] = event.currentTarget.files ?? [];
            // The same file picked again (after fixing it) fires a change only once it's cleared.
            event.currentTarget.value = "";
            if (!file) {
              return;
            }
            try {
              const table = await readCsvFile(file);
              setError(null);
              onPicked({ name: file.name, table });
            } catch (error_) {
              setError(error_ instanceof Error ? error_.message : "The file couldn't be read.");
            }
          }}
        />
      </label>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
};
