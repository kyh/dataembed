"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import Link from "next/link";
import { PlayIcon, SquareTerminalIcon } from "lucide-react";
import { ORPCError } from "@orpc/client";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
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

import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { MAX_SQL_ROWS, sqlErrorData } from "@repo/contract/sql/sql-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { ExportMenu } from "@/components/app/export-menu";
import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { downloadTable } from "@/lib/export-rows";
import { orpc } from "@/orpc/client";

import type { ErrorLocation } from "./error-location";
import { errorLocation } from "./error-location";
import { SqlResultGrid } from "./sql-result-grid";
import { useSqlDraft } from "./use-sql-draft";

const TITLE = "SQL console";
const ICON = <SquareTerminalIcon />;

/** Where a refused query went wrong, when the database said: its position in the text. */
const locationOf = (error: Error, sql: string): ErrorLocation | null => {
  const data = error instanceof ORPCError ? sqlErrorData.safeParse(error.data) : null;
  return data?.success && data.data.position !== null
    ? errorLocation(sql, data.data.position)
    : null;
};

/** A refused query: the database's message, and the line it points at with a caret. */
const SqlErrorNotice = ({ error, location }: { error: Error; location: ErrorLocation | null }) => (
  <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2">
    <p className="text-sm text-destructive">{error.message}</p>
    {location ? (
      <pre className="mt-1.5 overflow-x-auto font-mono text-xs text-muted-foreground">
        {`${location.line} | ${location.text}\n${" ".repeat(String(location.line).length + 3 + location.column)}^`}
      </pre>
    ) : null}
  </div>
);

const ResultSummary = ({ result }: { result: SqlResult }) => (
  <p className="text-xs text-muted-foreground">
    {formatCount(result.rows.length)} {pluralNoun(result.rows.length, "row")} in{" "}
    {formatCount(result.durationMs)} ms
    {result.truncated ? ` · cut to fit: at most ${formatCount(MAX_SQL_ROWS)} rows` : ""}
  </p>
);

/** No source to query: connect one first. */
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

/**
 * Read-only SQL against one of the workspace's data sources (`sql.query`): one statement that
 * reads, run with ⌘↵, its rows below. A run is a mutation so nothing retries or refetches it;
 * a refused query shows where it went wrong instead of a toast.
 */
export const SqlConsole = () => {
  const workspace = useWorkspaceSlug();
  const editorId = useId();
  const editor = useRef<HTMLTextAreaElement>(null);
  const { dataSources } = useSuspenseQuery(
    orpc.dataSources.list.queryOptions({ input: { workspace } }),
  ).data;
  const [picked, setPicked] = useState<string | null>(null);
  const source = dataSources.find((candidate) => candidate.id === picked) ?? dataSources[0];
  const { setSql, sql } = useSqlDraft(workspace);
  // The text the shown error is about: an edit since moves what its position points at.
  const [ran, setRan] = useState("");
  const query = useMutation(orpc.sql.query.mutationOptions({ meta: { errorToast: false } }));

  if (!source) {
    return (
      <>
        <PageHeader icon={ICON} title={TITLE} />
        <NoSources workspace={workspace} />
      </>
    );
  }

  const run = () => {
    if (sql.trim() === "" || query.isPending) {
      return;
    }
    setRan(sql);
    query.mutate(
      { dataSource: source.id, limit: MAX_SQL_ROWS, sql, workspace },
      {
        onError: (error) => {
          const location = locationOf(error, sql);
          if (location && editor.current) {
            editor.current.focus();
            editor.current.setSelectionRange(location.offset, location.offset + 1);
          }
        },
      },
    );
  };
  const runOnShortcut = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      run();
    }
  };

  const result = query.data;
  return (
    <>
      <PageHeader icon={ICON} title={TITLE} />
      <div className="flex shrink-0 flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={source.id}
            onValueChange={(next) =>
              setPicked(dataSources.find((candidate) => candidate.id === next)?.id ?? null)
            }
          >
            <SelectTrigger aria-label="Data source" className="min-w-40">
              <SelectValue>{source.name}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {dataSources.map((candidate) => (
                <SelectItem key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">Read-only · stops after 30 s</span>
          <div className="ms-auto flex items-center gap-2">
            <ExportMenu
              disabled={!result || result.rows.length === 0}
              progress={null}
              onExport={(format) => {
                if (result) {
                  downloadTable(
                    { columns: result.columns.map((column) => column.name), rows: result.rows },
                    format,
                    `${source.name} query`,
                  );
                }
              }}
            />
            <Button loading={query.isPending} disabled={sql.trim() === ""} onClick={run}>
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
        {query.error ? (
          <SqlErrorNotice error={query.error} location={locationOf(query.error, ran)} />
        ) : null}
        {result ? <ResultSummary result={result} /> : null}
      </div>
      {result && !query.error ? <SqlResultGrid key={query.submittedAt} result={result} /> : null}
    </>
  );
};

/** The console's frame while its data sources load. */
export const SqlConsoleSkeleton = () => (
  <>
    <PageHeader icon={ICON} title={TITLE} />
    <div className="flex flex-col gap-2 px-4 py-3">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-32 w-full" />
    </div>
  </>
);
