"use client";

import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { formatCount, pluralize } from "@repo/contract/text";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { SparklesIcon, WandIcon } from "lucide-react";

import { SHORTCUTS } from "#/lib/shortcuts.ts";

import { SqlResultGrid } from "./sql-result-grid.tsx";
import type { SqlAnswer, SqlRun, SqlRunFailed } from "./use-sql-run.ts";

export const SqlErrorNotice = ({
  fixing,
  location,
  message,
  onAsk,
  onFix,
}: {
  fixing: boolean;
  location: ErrorLocation | null;
  message: string;
  onAsk: (() => void) | null;
  onFix: (() => void) | null;
}) => (
  <div
    role="alert"
    className="flex flex-wrap items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2"
  >
    <div className="min-w-0 flex-1">
      <p className="text-sm text-destructive">{message}</p>
      {location ? (
        <pre className="mt-1.5 overflow-x-auto font-mono text-xs text-muted-foreground">
          {`${location.line} | ${location.text}\n${" ".repeat(String(location.line).length + 3 + location.column)}^`}
        </pre>
      ) : null}
    </div>
    {onFix ? (
      <Button variant="outline" size="sm" loading={fixing} onClick={onFix}>
        <WandIcon />
        Fix with AI
      </Button>
    ) : null}
    {onAsk ? (
      <Button variant="outline" size="sm" onClick={onAsk}>
        <SparklesIcon />
        Ask the copilot
      </Button>
    ) : null}
  </div>
);

const statementCount = (count: number) => (count > 1 ? ` · ${pluralize(count, "statement")}` : "");

type SettledRun = Extract<SqlRun, { phase: "done" | "failed" | "stopped" }>;

export const settledOf = (run: SqlRun) =>
  run.phase === "done" || run.phase === "failed" || run.phase === "stopped" ? run : null;

const changedText = ({ result, written }: SqlAnswer) => {
  if (written === null) {
    return pluralize(result.rows.length, "row");
  }

  const changed = written.rowCount === null ? "" : ` · ${pluralize(written.rowCount, "row")}`;

  const returned =
    result.columns.length > 0 ? ` · ${pluralize(result.rows.length, "row")} returned` : "";

  return `${written.command}${changed}${returned}`;
};

const AnswerSummary = ({ answer, run }: { answer: SqlAnswer; run: SettledRun }) => (
  <p className="text-xs text-muted-foreground">
    {changedText(answer)} in {formatCount(answer.result.durationMs)} ms · {run.target.source.name}
    {statementCount(run.answers.length)}
    {run.target.mode === "transaction" ? " · one transaction" : ""}
    {answer.result.truncated ? " · cut to fit: more rows matched, or long values were cut" : ""}
  </p>
);

export const RunStatus = ({
  fixing,
  onAsk,
  onFix,
  run,
}: {
  fixing: boolean;
  onAsk: ((failed: SqlRunFailed) => void) | null;
  onFix: ((failed: SqlRunFailed) => void) | null;
  run: SqlRun;
}) => {
  switch (run.phase) {
    case "idle":
    case "done": {
      return null;
    }

    case "running": {
      const total = run.target.statements.length;

      return (
        <output className="block text-xs text-muted-foreground">
          Running on {run.target.source.name}
          {total > 1 && run.target.mode === "each"
            ? `, statement ${formatCount(run.answers.length + 1)} of ${formatCount(total)}`
            : ""}
          {run.target.mode === "transaction"
            ? `, ${pluralize(total, "statement")} in one transaction`
            : ""}
          …
        </output>
      );
    }

    case "stopped": {
      return (
        <output className="block text-xs text-muted-foreground">
          Stopped: the database cancelled the query.
        </output>
      );
    }

    case "failed": {
      return (
        <SqlErrorNotice
          fixing={fixing}
          location={run.location}
          message={run.message}
          onAsk={
            onAsk
              ? () => {
                  onAsk(run);
                }
              : null
          }
          onFix={
            onFix
              ? () => {
                  onFix(run);
                }
              : null
          }
        />
      );
    }

    default: {
      return run satisfies never;
    }
  }
};

const answerLabel = (answer: SqlAnswer, index: number) =>
  `${formatCount(index + 1)}: ${answer.statement.sql.split("\n", 1)[0] ?? ""}`;

interface PickedTab {
  onPick: (index: number) => void;
  picked: number;
}

const SettledResults = ({ onPick, picked, run }: PickedTab & { run: SettledRun }) => {
  const answer = run.answers.at(picked);

  if (!answer) {
    return null;
  }

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-4 pb-2">
        {run.answers.length > 1 ? (
          <Tabs
            value={picked}
            onValueChange={(value: number) => {
              onPick(value);
            }}
          >
            <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
              {run.answers.map((each, index) => (
                <TabsTrigger
                  key={`${each.statement.from}`}
                  value={index}
                  className="max-w-48 flex-none"
                >
                  <span className="truncate font-mono text-xs">{answerLabel(each, index)}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : null}
        <AnswerSummary answer={answer} run={run} />
      </div>
      <SqlResultGrid key={`${run.id}:${picked}`} busy={false} result={answer.result} />
    </>
  );
};

const NothingRunYet = () => {
  const runHint = useHotkeyLabel(SHORTCUTS.runQuery.defaultHotkey);

  return (
    <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-1.5 border-t px-6 text-center">
      <p className="text-(length:--ui-text) text-muted-foreground">
        Rows show here once a query runs.
      </p>
      <p className="flex items-center gap-1.5 text-xs text-subtle-foreground">
        <Kbd>{runHint}</Kbd> runs the statement the caret is in
      </p>
    </div>
  );
};

export const RunResult = ({ onPick, picked, run }: PickedTab & { run: SqlRun }) => {
  if (run.phase === "idle") {
    return <NothingRunYet />;
  }

  if (run.phase === "running") {
    const shown = run.answers.at(-1) ?? run.previous?.answers.at(-1);

    return shown ? <SqlResultGrid busy result={shown.result} /> : null;
  }

  return <SettledResults run={run} picked={picked} onPick={onPick} />;
};
