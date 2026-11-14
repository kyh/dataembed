"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { PlayIcon, SquareTerminalIcon } from "lucide-react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { formatCount, pluralize } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { ExportMenu } from "@/components/app/export-menu";
import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { downloadTable } from "@/lib/export-rows";
import { orpc } from "@/orpc/client";

import type { SqlEditorHandle } from "./sql-editor";
import { SqlResultGrid } from "./sql-result-grid";
import { useSqlDraft } from "./use-sql-draft";
import type { SqlRun, SqlRunDone } from "./use-sql-run";
import { useSqlRun } from "./use-sql-run";

const TITLE = "SQL console";
const ICON = <SquareTerminalIcon />;
/** The editor's height, the same in the static shell, before CodeMirror loads and after. */
const EDITOR_HEIGHT = "h-40";

/** CodeMirror is large and only this page needs it; it can't render on the server either. */
const SqlEditor = dynamic(
  async () => {
    const { SqlEditor: Editor } = await import("./sql-editor");
    return Editor;
  },
  { ssr: false },
);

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
    {pluralize(run.result.rows.length, "row")} in {formatCount(run.result.durationMs)} ms ·{" "}
    {run.target.source.name}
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
  const editor = useRef<SqlEditorHandle>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const source = sources.find((candidate) => candidate.id === picked) ?? sources[0];
  const { data: completion } = useQuery(
    orpc.objects.tables.queryOptions({ input: { dataSource: source.id, workspace } }),
  );
  const { setSql, sql } = useSqlDraft(workspace);
  const { run, start } = useSqlRun({ source, sql });
  const runHint = useHotkeyLabel("Mod+Enter");

  const runAndPoint =
    start === null
      ? null
      : async () => {
          const settled = await start();
          if (settled.phase === "failed" && settled.location !== null) {
            editor.current?.pointAt(settled.location.offset);
          }
        };

  const shown = run.phase === "done" ? run : null;
  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <ItemSelect
            aria-label="Data source"
            className="min-w-40"
            items={sources.map(({ id, name }) => ({ label: name, value: id }))}
            value={source.id}
            onValueChange={setPicked}
          />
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
              <Kbd className="bg-primary-foreground/15 text-primary-foreground">{runHint}</Kbd>
            </Button>
          </div>
        </div>
        <div
          className={`${EDITOR_HEIGHT} max-h-[40dvh] min-h-32 resize-y overflow-hidden rounded-md border border-input font-mono text-sm shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30`}
        >
          <SqlEditor
            ref={editor}
            completion={completion}
            value={sql}
            onChange={setSql}
            onRun={() => {
              void runAndPoint?.();
            }}
          />
        </div>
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
      <Skeleton className={`${EDITOR_HEIGHT} w-full`} />
    </div>
  </>
);
