"use client";

import { useMemo, useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { toast } from "@repo/ui/components/sonner";
import { Spinner } from "@repo/ui/components/spinner";

import { MAX_UNDO_ENTRIES } from "@repo/contract/activity/activity-schema";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordCount } from "@repo/contract/object/object-schema";
import type { ImportConflictPolicy } from "@repo/contract/record/import-schema";
import { importConflictPolicySchema } from "@repo/contract/record/import-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { useUndo } from "@/components/activity/use-undo";

import type { CsvFile } from "./csv-file-input";
import { CsvFileInput } from "./csv-file-input";
import type { ColumnMapping } from "./map-columns";
import { autoMapColumns, importTargets, rowsOf } from "./map-columns";
import { rowsLabel } from "./parse-csv";
import type { ImportRowFailure, ImportRun, ImportTotals } from "./use-import-batches";
import { useImportBatches } from "./use-import-batches";

const SKIP = "skip";
const KEY = "key";

const POLICIES: readonly { label: string; value: ImportConflictPolicy }[] = [
  { label: "Skip the row", value: "skip" },
  { label: "Update the record", value: "update" },
  { label: "Stop the import", value: "error" },
];

/** What a run did, or a dry run would do, in a sentence. */
const summaryOf = (object: CrmObject, totals: ImportTotals, dryRun: boolean) => {
  const parts = [
    totals.inserted > 0 && `${dryRun ? "adds" : "added"} ${recordCount(object, totals.inserted)}`,
    totals.updated > 0 && `${dryRun ? "updates" : "updated"} ${formatCount(totals.updated)}`,
    totals.skipped > 0 && `${dryRun ? "skips" : "skipped"} ${formatCount(totals.skipped)}`,
  ].filter((part) => part !== false);
  return `${dryRun ? "This import" : "The import"} ${parts.join(", ") || "changes nothing"}.`;
};

/** A row's line in the file, whose first line is the header. */
const lineOf = (index: number) => index + 2;

/** The first value of each column, so a person sees what they are mapping. */
const sampleOf = (file: CsvFile, index: number) =>
  file.table.rows.find((row) => (row[index] ?? "").trim() !== "")?.[index] ?? "";

const MappingRow = ({
  file,
  header,
  index,
  onChange,
  targets,
  value,
}: {
  file: CsvFile;
  header: string;
  index: number;
  onChange: (attributeId: string | null) => void;
  targets: readonly Attribute[];
  value: string | null;
}) => {
  const target = targets.find((candidate) => candidate.id === value);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
      <div className="min-w-0">
        <p className="truncate font-medium">{header}</p>
        <p className="truncate text-xs text-muted-foreground">{sampleOf(file, index) || "—"}</p>
      </div>
      <Select value={value ?? SKIP} onValueChange={(next) => onChange(next === SKIP ? null : next)}>
        <SelectTrigger aria-label={`Field for ${header}`} className="w-full">
          <SelectValue>{target?.label ?? "Don't import"}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SKIP}>Don&apos;t import</SelectItem>
          {targets.map((candidate) => (
            <SelectItem key={candidate.id} value={candidate.id}>
              {candidate.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </li>
  );
};

const Failures = ({
  failures,
  total,
}: {
  failures: readonly ImportRowFailure[];
  total: number;
}) => (
  <div className="grid gap-2">
    <p className="font-medium text-destructive">
      {formatCount(total)} {pluralNoun(total, "row")} can&apos;t be imported
    </p>
    <ul className="max-h-48 overflow-y-auto rounded-md border text-xs">
      {failures.map((failure) => (
        <li key={failure.index} className="flex gap-2 border-b px-3 py-1.5 last:border-b-0">
          <span className="shrink-0 text-muted-foreground tabular-nums">
            Line {lineOf(failure.index)}
          </span>
          <span className="min-w-0">{failure.message}</span>
        </li>
      ))}
    </ul>
    {failures.length < total ? (
      <p className="text-xs text-muted-foreground">
        The first {formatCount(failures.length)} are listed.
      </p>
    ) : null}
  </div>
);

const Progress = ({ run }: { run: Extract<ImportRun, { phase: "running" }> }) => (
  <output className="grid gap-2">
    <span className="flex items-center gap-2 text-muted-foreground">
      <Spinner className="size-4" />
      {run.dryRun ? "Checking" : "Importing"} {formatCount(run.done)} of {formatCount(run.total)}{" "}
      {pluralNoun(run.total, "row")}…
    </span>
    <span className="h-1.5 overflow-hidden rounded-full bg-muted">
      <span
        className="block h-full bg-primary transition-[width]"
        style={{ width: `${run.total === 0 ? 0 : (run.done / run.total) * 100}%` }}
      />
    </span>
  </output>
);

/** How rows find their records, and what a row that finds one does. */
const MatchFields = ({
  keyLabel,
  matchBy,
  matchable,
  onConflict,
  onMatchByChange,
  onConflictChange,
  policies,
}: {
  keyLabel: string;
  matchBy: string;
  matchable: readonly Attribute[];
  onConflict: ImportConflictPolicy;
  onConflictChange: (next: ImportConflictPolicy) => void;
  onMatchByChange: (next: string) => void;
  policies: typeof POLICIES;
}) => {
  const keyName = keyLabel ? `Key (${keyLabel})` : "Key";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-1.5">
        <FieldLabel>Find existing records by</FieldLabel>
        <Select value={matchBy} onValueChange={(next) => onMatchByChange(next ?? KEY)}>
          <SelectTrigger className="w-full">
            <SelectValue>
              {matchable.find((target) => target.id === matchBy)?.label ?? keyName}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={KEY}>{keyName}</SelectItem>
            {matchable.map((target) => (
              <SelectItem key={target.id} value={target.id}>
                {target.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <FieldLabel>When a row matches one</FieldLabel>
        <Select
          value={onConflict}
          onValueChange={(next) => {
            const parsed = importConflictPolicySchema.safeParse(next);
            if (parsed.success) {
              onConflictChange(parsed.data);
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue>
              {POLICIES.find((policy) => policy.value === onConflict)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {policies.map((policy) => (
              <SelectItem key={policy.value} value={policy.value}>
                {policy.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
};

/** Where a run is: its progress, what the check found, or what it wrote. */
const RunStatus = ({ object, run }: { object: CrmObject; run: ImportRun }) => {
  switch (run.phase) {
    case "idle": {
      return null;
    }
    case "running": {
      return <Progress run={run} />;
    }
    case "checked": {
      return (
        <div className="grid gap-3">
          <p>{summaryOf(object, run.totals, true)}</p>
          {run.totals.failed > 0 ? (
            <Failures failures={run.failures} total={run.totals.failed} />
          ) : null}
        </div>
      );
    }
    case "imported": {
      return (
        <p>
          {summaryOf(object, run.totals, false)} {run.stopped ? "The rest wasn't imported." : ""}
        </p>
      );
    }
    case "failed": {
      const wrote = run.totals.inserted + run.totals.updated > 0;
      return (
        <FieldError>
          {run.index === null ? "" : `Line ${lineOf(run.index)}: `}
          {run.message}{" "}
          {wrote ? `Before it stopped, ${summaryOf(object, run.totals, false).toLowerCase()}` : ""}
        </FieldError>
      );
    }
    default: {
      return run satisfies never;
    }
  }
};

/** The footer's next step for where a run is: check, import (maybe without the failing rows), stop. */
const RunActions = ({
  canCheck,
  onCheck,
  onDone,
  onImport,
  onStop,
  passing,
  rows,
  run,
}: {
  canCheck: boolean;
  onCheck: () => void;
  onDone: () => void;
  onImport: (rows: readonly JsonObject[]) => void;
  onStop: () => void;
  passing: readonly JsonObject[];
  rows: readonly JsonObject[];
  run: ImportRun;
}) => {
  if (run.phase === "running") {
    return (
      <Button variant="ghost" onClick={onStop}>
        Stop
      </Button>
    );
  }
  const finished = run.phase === "imported" || run.phase === "failed";
  const leaveOut = run.phase === "checked" && run.totals.failed > 0;
  return (
    <>
      <Button variant="ghost" onClick={onDone}>
        {finished ? "Close" : "Cancel"}
      </Button>
      {run.phase === "idle" || run.phase === "failed" ? (
        <Button disabled={!canCheck} onClick={onCheck}>
          Check {rowsLabel(rows.length)}
        </Button>
      ) : null}
      {run.phase === "checked" && !leaveOut ? (
        <Button onClick={() => onImport(rows)}>Import {rowsLabel(rows.length)}</Button>
      ) : null}
      {leaveOut && run.listedAll && passing.length > 0 ? (
        <Button onClick={() => onImport(passing)}>
          Import {formatCount(passing.length)}, leave out {formatCount(run.totals.failed)}
        </Button>
      ) : null}
    </>
  );
};

const ImportFlow = ({
  attributes,
  file,
  object,
  onDone,
}: {
  attributes: readonly Attribute[];
  file: CsvFile;
  object: CrmObject;
  onDone: () => void;
}) => {
  const targets = useMemo(() => importTargets(attributes), [attributes]);
  const [mapping, setMapping] = useState<ColumnMapping>(() =>
    autoMapColumns(file.table.headers, targets),
  );
  const [onConflict, setOnConflict] = useState<ImportConflictPolicy>("skip");
  const [matchBy, setMatchBy] = useState(KEY);
  const batches = useImportBatches();
  const offerUndo = useUndo();
  const { run } = batches;
  const rows = useMemo(() => rowsOf(file.table, mapping, targets), [file, mapping, targets]);
  const mapped = targets.filter((target) => mapping.includes(target.id));
  const options = { match: matchBy === KEY ? undefined : [matchBy], onConflict };
  const failed =
    run.phase === "checked" ? new Set(run.failures.map((failure) => failure.index)) : null;

  /** A change to what the import does: what was checked no longer holds. */
  const change = (apply: () => void) => {
    apply();
    batches.reset();
  };
  const importRows = async (picked: readonly JsonObject[]) => {
    const done = await batches.importRows(object.id, picked, options);
    if (done.phase === "imported" && !done.stopped) {
      const summary = summaryOf(object, done.totals, false);
      if (done.activityIds.length > 0 && done.activityIds.length <= MAX_UNDO_ENTRIES) {
        offerUndo(summary, done.activityIds);
      } else {
        toast.success(summary);
      }
      onDone();
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Import {object.labelPlural.toLowerCase()}</DialogTitle>
        <DialogDescription>
          {rowsLabel(file.table.rows.length)} from {file.name}. Pick the field each column fills;
          check the rows, then import them. A record it updates can be undone from its activity; the
          records it adds stay.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <ul className="grid max-h-72 gap-3 overflow-y-auto pr-1">
          {file.table.headers.map((header, index) => (
            <MappingRow
              key={`${index}:${header}`}
              file={file}
              header={header}
              index={index}
              targets={targets}
              value={mapping[index] ?? null}
              onChange={(attributeId) =>
                change(() =>
                  setMapping((previous) =>
                    previous.map((current, at) => {
                      if (at === index) {
                        return attributeId;
                      }
                      return current === attributeId ? null : current;
                    }),
                  ),
                )
              }
            />
          ))}
        </ul>
        <MatchFields
          keyLabel={targets
            .filter((target) => target.isPrimaryKey)
            .map((target) => target.label)
            .join(", ")}
          matchBy={matchBy}
          matchable={mapped.filter((target) => !target.isArray && !target.isPrimaryKey)}
          onConflict={onConflict}
          onConflictChange={(next) => change(() => setOnConflict(next))}
          onMatchByChange={(next) => change(() => setMatchBy(next))}
          policies={POLICIES.filter((policy) => policy.value !== "update" || object.canUpdate)}
        />
        <RunStatus object={object} run={run} />
      </FieldGroup>
      <DialogFooter className="items-center">
        <RunActions
          canCheck={mapped.length > 0}
          onCheck={() => {
            void batches.check(object.id, rows, options);
          }}
          onDone={onDone}
          onImport={(picked) => {
            void importRows(picked);
          }}
          onStop={() => batches.cancel()}
          passing={failed ? rows.filter((_, index) => !failed.has(index)) : rows}
          rows={rows}
          run={run}
        />
      </DialogFooter>
    </>
  );
};

interface ImportDialogProps {
  attributes: readonly Attribute[];
  object: CrmObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/**
 * Imports a CSV file into an object's table (`records.import`): each column mapped to a field,
 * every row checked first (a dry run), then written batch by batch.
 */
export const ImportDialog = ({ attributes, object, onOpenChange, open }: ImportDialogProps) => {
  const [file, setFile] = useState<CsvFile | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setFile(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        {file ? (
          <ImportFlow
            attributes={attributes}
            file={file}
            object={object}
            onDone={() => {
              onOpenChange(false);
              setFile(null);
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Import {object.labelPlural.toLowerCase()}</DialogTitle>
              <DialogDescription>
                A CSV file with a header row: each column fills a field you pick next.
              </DialogDescription>
            </DialogHeader>
            <CsvFileInput onPicked={setFile} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
