"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import Link from "next/link";
import { PlayIcon, SquareTerminalIcon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Textarea } from "@repo/ui/components/textarea";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { ExportMenu } from "@/components/app/export-menu";
import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { downloadTable } from "@/lib/export-rows";
import { orpc } from "@/orpc/client";

import { SqlResultGrid } from "./sql-result-grid";
import { useSqlDraft } from "./use-sql-draft";
import type { SqlRun, SqlRunDone } from "./use-sql-run";
import { useSqlRun } from "./use-sql-run";

const TITLE = "SQL console";
const ICON = <SquareTerminalIcon />;

const SqlErrorNotice = ({
  location,
  message,
}: {
  location: ErrorLocation | null;
  message: string;
}) => (
  <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2">
    <p className="text-sm text-destructive">{message}</p>
    {location ? (
      <pre className="mt-1.5 overflow-x-auto font-mono text-xs text-muted-foreground">
        {`${location.line} | ${location.text}\n${" ".repeat(String(location.line).length + 3 + location.column)}^`}
      </pre>
    ) : null}
  </div>
);

const ResultSummary = ({ run }: { run: SqlRunDone }) => (
  <p className="text-xs text-muted-foreground">
    {formatCount(run.result.rows.length)} {pluralNoun(run.result.rows.length, "row")} in{" "}
    {formatCount(run.result.durationMs)} ms · {run.target.source.name}
    {run.result.truncated ? " · cut to fit: more rows matched, or long values were cut" : ""}
  </p>
);

const RunStatus = ({ run }: { run: SqlRun }) => {
  switch (run.phase) {
    case "idle": {
      return null;
    }
    case "running": {
      return (
        <output className="block text-xs text-muted-foreground">
          Running on {run.target.source.name}…
        </output>
      );
    }
    case "done": {
      return <ResultSummary run={run} />;
    }
    case "failed": {
      return <SqlErrorNotice location={run.location} message={run.message} />;
    }
    default: {
      return run satisfies never;
    }
  }
};

/** Keyed by the run: each answer's grid starts fresh. A failure shows no stale rows. */
const RunResult = ({ run }: { run: SqlRun }) => {
  switch (run.phase) {
    case "idle":
    case "failed": {
      return null;
    }
    case "running": {
      return run.previous ? (
        <SqlResultGrid key={run.previous.id} busy result={run.previous.result} />
      ) : null;
    }
    case "done": {
      return <SqlResultGrid key={run.id} busy={false} result={run.result} />;
    }
    default: {
      return run satisfies never;
    }
  }
};

const NoSources = ({ workspace }: { workspace: string }) => (
  <div className="flex flex-col items-start gap-3 p-8 text-sm">
    <p className="text-muted-foreground">Connect a database to query it here.</p>
    <Link
      href={settingsHref(workspace, "data-sources")}
      className={buttonVariants({ size: "sm", variant: "outline" })}
    >
      Data sources
    </Link>
  </div>
);

const ConsoleBody = ({ sources }: { sources: readonly [DataSource, ...DataSource[]] }) => {
  const workspace = useWorkspaceSlug();
  const editorId = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const source = sources.find((candidate) => candidate.id === picked) ?? sources[0];
  const { setSql, sql } = useSqlDraft(workspace);
  const { run, start } = useSqlRun({ source, sql });

  const runAndPoint =
    start === null
      ? null
      : async () => {
          const settled = await start();
          if (settled.phase === "failed" && settled.location !== null) {
            const { offset } = settled.location;
            editor.current?.focus();
            editor.current?.setSelectionRange(offset, offset + 1);
          }
        };
  const runOnShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void runAndPoint?.();
    }
  };

  const shown = run.phase === "done" ? run : null;
  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={source.id}
            onValueChange={(next) =>
              setPicked(sources.find((candidate) => candidate.id === next)?.id ?? null)
            }
          >
            <SelectTrigger aria-label="Data source" className="min-w-40">
              <SelectValue>{source.name}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {sources.map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">Read-only · stops after 30 s</span>
          <div className="ms-auto flex items-center gap-2">
            <ExportMenu
              disabled={shown === null || shown.result.rows.length === 0}
              progress={null}
              onExport={(format) => {
                if (shown) {
                  downloadTable(
                    {
                      columns: shown.result.columns.map((column) => column.name),
                      rows: shown.result.rows,
                    },
                    format,
                    `${shown.target.source.name} query`,
                  );
                }
              }}
            />
            <Button
              loading={run.phase === "running"}
              disabled={start === null}
              onClick={() => {
                void runAndPoint?.();
              }}
            >
              <PlayIcon />
              Run
              <Kbd className="bg-primary-foreground/15 text-primary-foreground">⌘↵</Kbd>
            </Button>
          </div>
        </div>
        <label htmlFor={editorId} className="sr-only">
          Query
        </label>
        <Textarea
          ref={editor}
          id={editorId}
          value={sql}
          rows={6}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="SELECT * FROM companies LIMIT 10"
          className="max-h-[40dvh] min-h-32 resize-y font-mono text-sm md:text-sm"
          onChange={(event) => setSql(event.target.value)}
          onKeyDown={runOnShortcut}
        />
        <RunStatus run={run} />
      </div>
      <RunResult run={run} />
    </>
  );
};

export const SqlConsole = () => {
  const workspace = useWorkspaceSlug();
  const { dataSources } = useSuspenseQuery(
    orpc.dataSources.list.queryOptions({ input: { workspace } }),
  ).data;
  const [first, ...rest] = dataSources;
  return (
    <>
      <PageHeader icon={ICON} title={TITLE} />
      {first ? <ConsoleBody sources={[first, ...rest]} /> : <NoSources workspace={workspace} />}
    </>
  );
};

export const SqlConsoleSkeleton = () => (
  <>
    <PageHeader icon={ICON} title={TITLE} />
    <div className="flex flex-col gap-2 px-4 py-3">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-32 w-full" />
    </div>
  </>
);
