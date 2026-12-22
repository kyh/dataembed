"use client";

import { MAX_UNDO_ENTRIES } from "@repo/contract/activity/activity-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { recordCount } from "@repo/contract/object/object-schema";
import type {
  ImportConflictPolicy,
  ImportCounts,
  ImportFailure,
} from "@repo/contract/record/import-schema";
import { formatCount, pluralize } from "@repo/contract/text";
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
import { ItemSelect } from "@repo/ui/components/item-select";
import { Progress, ProgressLabel } from "@repo/ui/components/progress";
import { Spinner } from "@repo/ui/components/spinner";
import { busyClose } from "@repo/ui/lib/busy-close";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { useUndo } from "#/components/activity/use-undo.ts";

import type { CsvFile } from "./csv-file-input.tsx";
import { CsvFileInput } from "./csv-file-input.tsx";
import type { ImportMode, ImportRequest, ImportRun, SettledImportRun } from "./import-run.ts";
import { rowOf, rowSpanText, rowsSentBy } from "./import-run.ts";
import type { ColumnMapping } from "./map-columns.ts";
import { autoMapColumns, importTargets, rowsOf } from "./map-columns.ts";
import { useImportRun } from "./use-import-run.ts";

const SKIP = "skip";
const KEY = "key";

const POLICIES: readonly { label: string; value: ImportConflictPolicy }[] = [
  { label: "Skip the row", value: "skip" },
  { label: "Update the record", value: "update" },
  { label: "Stop the import", value: "error" },
];

const summaryOf = (object: DataObject, counts: ImportCounts, mode: ImportMode) => {
  const checking = mode === "check";

  const parts = [
    counts.inserted > 0 && `${checking ? "adds" : "added"} ${recordCount(object, counts.inserted)}`,
    counts.updated > 0 && `${checking ? "updates" : "updated"} ${formatCount(counts.updated)}`,
    counts.skipped > 0 && `${checking ? "skips" : "skipped"} ${formatCount(counts.skipped)}`,
  ].filter((part) => part !== false);

  return `${checking ? "This import" : "The import"} ${parts.join(", ") || "changes nothing"}.`;
};

const sampleOf = (file: CsvFile, index: number) =>
  file.table.rows.find((row) => (row[index] ?? "").trim() !== "")?.[index] ?? "";

const anyLanded = (written: ImportCounts) =>
  written.inserted + written.updated + written.skipped > 0;

const itemOf = (field: Field) => ({ label: field.label, value: field.id });

const MappingRow = ({
  disabled,
  header,
  onChange,
  sample,
  targets,
  value,
}: {
  disabled: boolean;
  header: string;
  onChange: (fieldId: string | null) => void;
  sample: string;
  targets: readonly Field[];
  value: string | null;
}) => (
  <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
    <div className="min-w-0">
      <p className="truncate font-medium">{header}</p>
      <p className="truncate text-xs text-muted-foreground">{sample || "—"}</p>
    </div>
    <ItemSelect
      aria-label={`Field for ${header}`}
      className="w-full"
      disabled={disabled}
      items={[{ label: "Don't import", value: SKIP }, ...targets.map(itemOf)]}
      value={value ?? SKIP}
      onValueChange={(next) => {
        onChange(next === SKIP ? null : next);
      }}
    />
  </li>
);

const Failures = ({ failures, total }: { failures: readonly ImportFailure[]; total: number }) => (
  <div className="grid gap-2">
    <p className="font-medium text-destructive">{pluralize(total, "row")} can&apos;t be imported</p>
    <ul className="max-h-48 overflow-y-auto rounded-md border text-xs">
      {failures.map((failure) => (
        <li key={failure.index} className="flex gap-2 border-b px-3 py-1.5 last:border-b-0">
          <span className="shrink-0 text-muted-foreground tabular-nums">
            Row {rowOf(failure.index)}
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

const progressText = (run: Extract<ImportRun, { phase: "checking" | "importing" }>) => {
  if (run.phase === "importing" && run.stopping) {
    return "Stopping after this batch…";
  }

  const verb = run.phase === "checking" ? "Checking" : "Importing";

  return `${verb} ${formatCount(run.done)} of ${pluralize(run.total, "row")}…`;
};

const RunProgress = ({ run }: { run: Extract<ImportRun, { phase: "checking" | "importing" }> }) => (
  <Progress className="gap-2" max={run.total} value={run.done}>
    <output className="flex items-center gap-2 text-muted-foreground">
      <Spinner className="size-4" />
      <ProgressLabel className="font-normal">{progressText(run)}</ProgressLabel>
    </output>
  </Progress>
);

const MatchFields = ({
  disabled,
  keyLabel,
  matchField,
  matchable,
  onConflict,
  onMatchByChange,
  onConflictChange,
  policies,
}: {
  disabled: boolean;
  keyLabel: string;
  matchField: Field | undefined;
  matchable: readonly Field[];
  onConflict: ImportConflictPolicy;
  onConflictChange: (next: ImportConflictPolicy) => void;
  onMatchByChange: (next: string) => void;
  policies: typeof POLICIES;
}) => {
  const matchById = useId();
  const onConflictId = useId();

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="grid gap-1.5">
        <FieldLabel htmlFor={matchById}>Find existing records by</FieldLabel>
        <ItemSelect
          id={matchById}
          className="w-full"
          disabled={disabled}
          items={[
            { label: keyLabel ? `Key (${keyLabel})` : "Key", value: KEY },
            ...matchable.map(itemOf),
          ]}
          value={matchField?.id ?? KEY}
          onValueChange={onMatchByChange}
        />
      </div>
      <div className="grid gap-1.5">
        <FieldLabel htmlFor={onConflictId}>When a row matches one</FieldLabel>
        <ItemSelect
          id={onConflictId}
          className="w-full"
          disabled={disabled}
          items={policies}
          value={onConflict}
          onValueChange={onConflictChange}
        />
      </div>
    </div>
  );
};

const RunStatus = ({ object, run, sent }: { object: DataObject; run: ImportRun; sent: number }) => {
  switch (run.phase) {
    case "idle": {
      return sent > 0 ? (
        <p className="text-muted-foreground">
          A check leaves out the {pluralize(sent, "row")} the import already reached.
        </p>
      ) : null;
    }

    case "checking":
    case "importing": {
      return <RunProgress run={run} />;
    }

    case "checked": {
      return (
        <div className="grid gap-3">
          <p>{summaryOf(object, run.would, "check")}</p>
          {run.failed > 0 ? <Failures failures={run.failures} total={run.failed} /> : null}
          {run.failed > 0 && run.next === null ? (
            <p className="text-muted-foreground">Fix the file, then check it again.</p>
          ) : null}
        </div>
      );
    }

    case "checkFailed": {
      return <FieldError>{run.message}</FieldError>;
    }

    case "imported": {
      return <p>{summaryOf(object, run.written, "import")}</p>;
    }

    case "importStopped": {
      return (
        <p>
          {summaryOf(object, run.written, "import")} It stopped before the other{" "}
          {pluralize(run.rest.rows.length, "row")}.
        </p>
      );
    }

    case "importFailed": {
      const wrote = run.written.inserted + run.written.updated > 0;

      return (
        <FieldError>
          {run.index === null ? "" : `Row ${rowOf(run.index)}: `}
          {run.message}{" "}
          {wrote
            ? `Before it stopped, ${summaryOf(object, run.written, "import").toLowerCase()}`
            : "Nothing was imported."}
        </FieldError>
      );
    }

    case "importUnconfirmed": {
      return (
        <FieldError>
          {rowSpanText(run.rows)} may have been saved: the database didn&apos;t confirm them. Look
          in the table before importing them again.{" "}
          {anyLanded(run.written)
            ? `Before them, ${summaryOf(object, run.written, "import").toLowerCase()}`
            : null}
        </FieldError>
      );
    }

    default: {
      const exhaustive: never = run;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const checkLabel = (rows: number, others: boolean) =>
  others ? `Check the other ${pluralize(rows, "row")}` : `Check ${pluralize(rows, "row")}`;

const RunActions = ({
  canCheck,
  onDone,
  onStart,
  onStop,
  request,
  run,
  someSent,
}: {
  canCheck: boolean;
  onDone: () => void;
  onStart: (request: ImportRequest) => void;
  onStop: () => void;
  request: ImportRequest<"check">;
  run: ImportRun;
  someSent: boolean;
}) => {
  const leave = (label: "Cancel" | "Close") => (
    <Button variant="ghost" onClick={onDone}>
      {label}
    </Button>
  );

  switch (run.phase) {
    case "idle":
    case "checkFailed": {
      return (
        <>
          {leave(someSent ? "Close" : "Cancel")}
          {request.rows.length > 0 ? (
            <Button
              disabled={!canCheck}
              onClick={() => {
                onStart(request);
              }}
            >
              {checkLabel(request.rows.length, someSent)}
            </Button>
          ) : null}
        </>
      );
    }

    case "checking": {
      return (
        <Button variant="ghost" onClick={onStop}>
          Stop
        </Button>
      );
    }

    case "importing": {
      return (
        <Button variant="ghost" disabled={run.stopping} onClick={onStop}>
          {run.stopping ? "Stopping…" : "Stop"}
        </Button>
      );
    }

    case "checked": {
      const { failed, next } = run;

      return (
        <>
          {leave("Cancel")}
          {next ? (
            <Button
              onClick={() => {
                onStart(next);
              }}
            >
              {failed === 0
                ? `Import ${pluralize(next.rows.length, "row")}`
                : `Import ${formatCount(next.rows.length)}, leave out ${formatCount(failed)}`}
            </Button>
          ) : null}
        </>
      );
    }

    case "imported": {
      return leave("Close");
    }

    case "importStopped":
    case "importFailed":
    case "importUnconfirmed": {
      const { rest } = run;

      return (
        <>
          {leave("Close")}
          {rest ? (
            <Button
              onClick={() => {
                onStart(rest);
              }}
            >
              {checkLabel(rest.rows.length, someSent)}
            </Button>
          ) : null}
        </>
      );
    }

    default: {
      const exhaustive: never = run;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const ImportFlow = ({
  fields,
  file,
  importRun,
  object,
  onDone,
}: {
  fields: readonly Field[];
  file: CsvFile;
  importRun: ReturnType<typeof useImportRun>;
  object: DataObject;
  onDone: () => void;
}) => {
  const targets = useMemo(() => importTargets(fields), [fields]);

  const [mapping, setMapping] = useState<ColumnMapping>(() =>
    autoMapColumns(file.table.headers, targets),
  );

  const [onConflict, setOnConflict] = useState<ImportConflictPolicy>("skip");
  const [matchBy, setMatchBy] = useState(KEY);
  const [sent, setSent] = useState<ReadonlySet<number>>(() => new Set());
  const offerUndo = useUndo();
  const { run } = importRun;
  const running = run.phase === "checking" || run.phase === "importing";

  const rows = useMemo(
    () =>
      rowsOf(file.table, mapping, targets).flatMap((values, index) =>
        sent.has(index) ? [] : [{ index, values }],
      ),
    [file, mapping, sent, targets],
  );

  const samples = useMemo(
    () => file.table.headers.map((_, index) => sampleOf(file, index)),
    [file],
  );

  const mapped = targets.filter((target) => mapping.includes(target.id));
  const matchable = mapped.filter((target) => !target.isArray && !target.isPrimaryKey);
  const matchField = matchable.find((target) => target.id === matchBy);

  const request: ImportRequest<"check"> = {
    mode: "check",
    object: object.id,
    options: { match: matchField ? [matchField.id] : undefined, onConflict },
    rows,
  };

  const change = (apply: () => void) => {
    apply();
    importRun.stop();
  };

  const settle = (ran: ImportRequest, done: SettledImportRun | null) => {
    switch (done?.phase) {
      case undefined:
      case "idle":
      case "checked":
      case "checkFailed": {
        return;
      }

      case "imported":
      case "importStopped":
      case "importFailed":
      case "importUnconfirmed": {
        if (done.phase !== "imported") {
          const now = rowsSentBy(ran, done);
          setSent((before) => new Set([...before, ...now]));
        }

        const { activityIds } = done.written;
        const summary = summaryOf(object, done.written, "import");

        if (activityIds.length > 0 && activityIds.length <= MAX_UNDO_ENTRIES) {
          offerUndo(summary, activityIds);
        } else if (done.phase === "imported") {
          toast.success(summary);
        }

        if (done.phase === "imported") {
          onDone();
        }

        return;
      }

      default: {
        const exhaustive: never = done;
        throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
      }
    }
  };

  const start = async (next: ImportRequest) => {
    settle(next, await importRun.start(next));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Import {object.labelPlural.toLowerCase()}</DialogTitle>
        <DialogDescription>
          {pluralize(file.table.rows.length, "row")} from {file.name}. Pick the field each column
          fills; check the rows, then import them. A record it updates can be undone from its
          activity; the records it adds stay.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <ul className="grid max-h-72 gap-3 overflow-y-auto pr-1">
          {file.table.headers.map((header, index) => (
            <MappingRow
              key={`${index}:${header}`}
              disabled={running}
              header={header}
              sample={samples[index] ?? ""}
              targets={targets}
              value={mapping[index] ?? null}
              onChange={(fieldId) => {
                change(() => {
                  setMapping((previous) =>
                    previous.map((current, at) => {
                      if (at === index) {
                        return fieldId;
                      }

                      return current === fieldId ? null : current;
                    }),
                  );
                });
              }}
            />
          ))}
        </ul>
        <MatchFields
          disabled={running}
          keyLabel={targets
            .filter((target) => target.isPrimaryKey)
            .map((target) => target.label)
            .join(", ")}
          matchField={matchField}
          matchable={matchable}
          onConflict={onConflict}
          onConflictChange={(next) => {
            change(() => {
              setOnConflict(next);
            });
          }}
          onMatchByChange={(next) => {
            change(() => {
              setMatchBy(next);
            });
          }}
          policies={POLICIES.filter(
            (policy) => policy.value !== "update" || object.writeAccess.update.allowed,
          )}
        />
        <RunStatus object={object} run={run} sent={sent.size} />
      </FieldGroup>
      <DialogFooter className="items-center">
        <RunActions
          canCheck={mapped.length > 0}
          request={request}
          run={run}
          someSent={sent.size > 0}
          onDone={onDone}
          onStart={(next) => {
            void start(next);
          }}
          onStop={() => {
            importRun.stop();
          }}
        />
      </DialogFooter>
    </>
  );
};

interface ImportDialogProps {
  fields: readonly Field[];
  object: DataObject;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

interface ImportBodyProps {
  fields: readonly Field[];
  importRun: ReturnType<typeof useImportRun>;
  object: DataObject;
  onDone: () => void;
}

const ImportBody = ({ fields, importRun, object, onDone }: ImportBodyProps) => {
  const [file, setFile] = useState<CsvFile | null>(null);

  return file ? (
    <ImportFlow fields={fields} file={file} importRun={importRun} object={object} onDone={onDone} />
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
  );
};

export const ImportDialog = ({ fields, object, onOpenChange, open }: ImportDialogProps) => {
  const importRun = useImportRun();
  const importing = importRun.run.phase === "importing";

  const finish = () => {
    importRun.stop();
    onOpenChange(false);
  };

  const close = busyClose({ busy: importing, onClose: finish });

  return (
    <Dialog open={open} {...close.root}>
      <DialogContent className="sm:max-w-2xl" {...close.content}>
        {open ? (
          <ImportBody fields={fields} importRun={importRun} object={object} onDone={finish} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
