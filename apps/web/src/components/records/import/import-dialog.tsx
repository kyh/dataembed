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
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordCount } from "@repo/contract/object/object-schema";
import type {
  ImportConflictPolicy,
  ImportCounts,
  ImportFailure,
} from "@repo/contract/record/import-schema";
import { importConflictPolicySchema } from "@repo/contract/record/import-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { useUndo } from "@/components/activity/use-undo";

import type { CsvFile } from "./csv-file-input";
import { CsvFileInput } from "./csv-file-input";
import type { ImportMode, ImportRequest, ImportRun, SettledImportRun } from "./import-run";
import { lineOf } from "./import-run";
import type { ColumnMapping } from "./map-columns";
import { autoMapColumns, importTargets, rowsOf } from "./map-columns";
import { rowsLabel } from "./parse-csv";
import { useImportRun } from "./use-import-run";

const SKIP = "skip";
const KEY = "key";

const POLICIES: readonly { label: string; value: ImportConflictPolicy }[] = [
  { label: "Skip the row", value: "skip" },
  { label: "Update the record", value: "update" },
  { label: "Stop the import", value: "error" },
];

const summaryOf = (object: CrmObject, counts: ImportCounts, mode: ImportMode) => {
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

/** A batch that lands counts every row it holds, so any count means rows before the rest. */
const anyLanded = (written: ImportCounts) =>
  written.inserted + written.updated + written.skipped > 0;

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
  onChange: (attributeId: string | null) => void;
  sample: string;
  targets: readonly Attribute[];
  value: string | null;
}) => {
  const target = targets.find((candidate) => candidate.id === value);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
      <div className="min-w-0">
        <p className="truncate font-medium">{header}</p>
        <p className="truncate text-xs text-muted-foreground">{sample || "—"}</p>
      </div>
      <Select
        disabled={disabled}
        value={value ?? SKIP}
        onValueChange={(next) => onChange(next === SKIP ? null : next)}
      >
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

const Failures = ({ failures, total }: { failures: readonly ImportFailure[]; total: number }) => (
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

const progressText = (run: Extract<ImportRun, { phase: "checking" | "importing" }>) => {
  if (run.phase === "importing" && run.stopping) {
    return "Stopping after this batch…";
  }
  const verb = run.phase === "checking" ? "Checking" : "Importing";
  return `${verb} ${formatCount(run.done)} of ${formatCount(run.total)} ${pluralNoun(run.total, "row")}…`;
};

const Progress = ({ run }: { run: Extract<ImportRun, { phase: "checking" | "importing" }> }) => (
  <output className="grid gap-2">
    <span className="flex items-center gap-2 text-muted-foreground">
      <Spinner className="size-4" />
      {progressText(run)}
    </span>
    <span className="h-1.5 overflow-hidden rounded-full bg-muted">
      <span
        className="block h-full bg-primary transition-[width]"
        style={{ width: `${run.total === 0 ? 0 : (run.done / run.total) * 100}%` }}
      />
    </span>
  </output>
);

const MatchFields = ({
  disabled,
  keyLabel,
  matchBy,
  matchable,
  onConflict,
  onMatchByChange,
  onConflictChange,
  policies,
}: {
  disabled: boolean;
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
        <Select
          disabled={disabled}
          value={matchBy}
          onValueChange={(next) => onMatchByChange(next ?? KEY)}
        >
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
          disabled={disabled}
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

const RunStatus = ({ object, run }: { object: CrmObject; run: ImportRun }) => {
  switch (run.phase) {
    case "idle": {
      return null;
    }
    case "checking":
    case "importing": {
      return <Progress run={run} />;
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
          {rowsLabel(run.rest.rows.length)}.
        </p>
      );
    }
    case "importFailed": {
      const wrote = run.written.inserted + run.written.updated > 0;
      return (
        <FieldError>
          {run.index === null ? "" : `Line ${lineOf(run.index)}: `}
          {run.message}{" "}
          {wrote
            ? `Before it stopped, ${summaryOf(object, run.written, "import").toLowerCase()}`
            : "Nothing was imported."}
        </FieldError>
      );
    }
    default: {
      return run satisfies never;
    }
  }
};

const RunActions = ({
  canCheck,
  onDone,
  onStart,
  onStop,
  request,
  run,
}: {
  canCheck: boolean;
  onDone: () => void;
  onStart: (request: ImportRequest) => void;
  onStop: () => void;
  request: ImportRequest<"check">;
  run: ImportRun;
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
          {leave("Cancel")}
          <Button disabled={!canCheck} onClick={() => onStart(request)}>
            Check {rowsLabel(request.rows.length)}
          </Button>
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
            <Button onClick={() => onStart(next)}>
              {failed === 0
                ? `Import ${rowsLabel(next.rows.length)}`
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
    case "importFailed": {
      const { rest } = run;
      return (
        <>
          {leave("Close")}
          <Button onClick={() => onStart(rest)}>
            {anyLanded(run.written)
              ? `Check the other ${rowsLabel(rest.rows.length)}`
              : `Check ${rowsLabel(rest.rows.length)}`}
          </Button>
        </>
      );
    }
    default: {
      return run satisfies never;
    }
  }
};

const ImportFlow = ({
  attributes,
  file,
  importRun,
  object,
  onDone,
}: {
  attributes: readonly Attribute[];
  file: CsvFile;
  importRun: ReturnType<typeof useImportRun>;
  object: CrmObject;
  onDone: () => void;
}) => {
  const targets = useMemo(() => importTargets(attributes), [attributes]);
  const [mapping, setMapping] = useState<ColumnMapping>(() =>
    autoMapColumns(file.table.headers, targets),
  );
  const [onConflict, setOnConflict] = useState<ImportConflictPolicy>("skip");
  const [matchBy, setMatchBy] = useState(KEY);
  const offerUndo = useUndo();
  const { run } = importRun;
  const running = run.phase === "checking" || run.phase === "importing";
  const rows = useMemo(
    () => rowsOf(file.table, mapping, targets).map((values, index) => ({ index, values })),
    [file, mapping, targets],
  );
  const samples = useMemo(
    () => file.table.headers.map((_, index) => sampleOf(file, index)),
    [file],
  );
  const mapped = targets.filter((target) => mapping.includes(target.id));
  const request: ImportRequest<"check"> = {
    mode: "check",
    object: object.id,
    options: { match: matchBy === KEY ? undefined : [matchBy], onConflict },
    rows,
  };

  /** A change to what the import does: what was checked no longer holds. */
  const change = (apply: () => void) => {
    apply();
    importRun.stop();
  };
  const settle = (done: SettledImportRun | null) => {
    switch (done?.phase) {
      case undefined:
      case "idle":
      case "checked":
      case "checkFailed": {
        return;
      }
      case "imported":
      case "importStopped":
      case "importFailed": {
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
        return done satisfies never;
      }
    }
  };
  const start = async (next: ImportRequest) => settle(await importRun.start(next));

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
              disabled={running}
              header={header}
              sample={samples[index] ?? ""}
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
          disabled={running}
          keyLabel={targets
            .filter((target) => target.isPrimaryKey)
            .map((target) => target.label)
            .join(", ")}
          matchBy={matchBy}
          matchable={mapped.filter((target) => !target.isArray && !target.isPrimaryKey)}
          onConflict={onConflict}
          onConflictChange={(next) => change(() => setOnConflict(next))}
          onMatchByChange={(next) => change(() => setMatchBy(next))}
          policies={POLICIES.filter(
            (policy) => policy.value !== "update" || object.writeAccess.update.allowed,
          )}
        />
        <RunStatus object={object} run={run} />
      </FieldGroup>
      <DialogFooter className="items-center">
        <RunActions
          canCheck={mapped.length > 0}
          request={request}
          run={run}
          onDone={onDone}
          onStart={(next) => {
            void start(next);
          }}
          onStop={() => importRun.stop()}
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

export const ImportDialog = ({ attributes, object, onOpenChange, open }: ImportDialogProps) => {
  const [file, setFile] = useState<CsvFile | null>(null);
  const importRun = useImportRun();
  const importing = importRun.run.phase === "importing";
  // The flow's own close skips the guard below, which a stale `importing` would trip.
  const finish = () => {
    importRun.stop();
    setFile(null);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          onOpenChange(true);
        } else if (!importing) {
          finish();
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl" showCloseButton={!importing}>
        {file ? (
          <ImportFlow
            attributes={attributes}
            file={file}
            importRun={importRun}
            object={object}
            onDone={finish}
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
