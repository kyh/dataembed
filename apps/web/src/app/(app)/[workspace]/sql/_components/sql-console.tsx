"use client";

import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  BookmarkPlusIcon,
  ListOrderedIcon,
  PlayIcon,
  SparklesIcon,
  SquareIcon,
  SquareTerminalIcon,
  WandSparklesIcon,
} from "lucide-react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { Tabs, TabsList, TabsTrigger } from "@repo/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import type { SavedQuery } from "@repo/contract/sql/saved-query-schema";
import { formatCount, pluralize } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { ExportMenu } from "@/components/app/export-menu";
import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useAskCopilot } from "@/components/layout/use-ask-copilot";
import { downloadTable } from "@/lib/export-rows";
import { orpc } from "@/orpc/client";

import { SaveQueryDialog } from "./save-query-dialog";
import { SavedQueriesMenu, savedQueryLayer } from "./saved-queries-menu";
import type { SqlEditorHandle } from "./sql-editor";
import { formatSql } from "./sql-format";
import { SqlHistoryMenu } from "./sql-history-menu";
import { SqlResultGrid } from "./sql-result-grid";
import type { SqlStatement } from "./sql-statements";
import { statementAt, statementsOf } from "./sql-statements";
import { useSqlDraft } from "./use-sql-draft";
import { useSqlHistory } from "./use-sql-history";
import type { SqlAnswer, SqlRun, SqlRunFailed } from "./use-sql-run";
import { useSqlRun } from "./use-sql-run";

const TITLE = "SQL console";
const ICON = <SquareTerminalIcon />;
const EDITOR_HEIGHT = "h-40";
const RUN = "Mod+Enter" satisfies HotkeyChord;
const RUN_ALL = "Mod+Shift+Enter" satisfies HotkeyChord;
const FORMAT = "Alt+Shift+F" satisfies HotkeyChord;

const SqlEditor = dynamic(
  async () => {
    const { SqlEditor: Editor } = await import("./sql-editor");

    return Editor;
  },
  { ssr: false },
);

const copilotPromptOf = (failed: SqlRunFailed) =>
  [
    `This query failed on the ${failed.target.source.name} data source:`,
    "",
    "```sql",
    failed.statement.sql,
    "```",
    "",
    `Postgres said: ${failed.message}`,
    "",
    "What's wrong with it, and how do I fix it?",
  ].join("\n");

const SqlErrorNotice = ({
  location,
  message,
  onAsk,
}: {
  location: ErrorLocation | null;
  message: string;
  onAsk: (() => void) | null;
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
    {onAsk ? (
      <Button variant="outline" size="sm" onClick={onAsk}>
        <SparklesIcon />
        Ask the copilot
      </Button>
    ) : null}
  </div>
);

const statementCount = (count: number) => (count > 1 ? ` · ${pluralize(count, "statement")}` : "");

const AnswerSummary = ({ answer, run }: { answer: SqlAnswer; run: SqlRun & { phase: "done" } }) => (
  <p className="text-xs text-muted-foreground">
    {pluralize(answer.result.rows.length, "row")} in {formatCount(answer.result.durationMs)} ms ·{" "}
    {run.target.source.name}
    {statementCount(run.answers.length)}
    {answer.result.truncated ? " · cut to fit: more rows matched, or long values were cut" : ""}
  </p>
);

const RunStatus = ({
  onAsk,
  run,
}: {
  onAsk: ((failed: SqlRunFailed) => void) | null;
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
          {total > 1
            ? `, statement ${formatCount(run.answers.length + 1)} of ${formatCount(total)}`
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
          location={run.location}
          message={run.message}
          onAsk={onAsk ? () => onAsk(run) : null}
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

const DoneResults = ({ run }: { run: SqlRun & { phase: "done" } }) => {
  const [picked, setPicked] = useState(run.answers.length - 1);
  const answer = run.answers.at(picked) ?? run.answers.at(-1);

  if (!answer) {
    return null;
  }

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-4 pb-2">
        {run.answers.length > 1 ? (
          <Tabs value={picked} onValueChange={(value: number) => setPicked(value)}>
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
      <SqlResultGrid key={picked} busy={false} result={answer.result} />
    </>
  );
};

const RunResult = ({ run }: { run: SqlRun }) => {
  switch (run.phase) {
    case "idle":
    case "failed":
    case "stopped": {
      return null;
    }

    case "running": {
      const shown = run.answers.at(-1) ?? run.previous?.answers.at(-1);

      return shown ? <SqlResultGrid busy result={shown.result} /> : null;
    }

    case "done": {
      return <DoneResults key={run.id} run={run} />;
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

const HintedButton = ({
  children,
  hint,
  label,
}: {
  children: React.ReactElement;
  hint: string;
  label: string;
}) => (
  <Tooltip>
    <TooltipTrigger render={children} />
    <TooltipContent side="bottom">
      {label}
      <Kbd>{hint}</Kbd>
    </TooltipContent>
  </Tooltip>
);

const ConsoleBody = ({ sources }: { sources: readonly [DataSource, ...DataSource[]] }) => {
  const workspace = useWorkspaceSlug();
  const editor = useRef<SqlEditorHandle>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const source = sources.find((candidate) => candidate.id === picked) ?? sources[0];

  const { data: completion } = useQuery(
    orpc.objects.tables.queryOptions({ input: { dataSource: source.id, workspace } }),
  );

  const saved = useQuery(orpc.savedQueries.list.queryOptions({ input: { workspace } })).data;
  const opened = saved?.queries.find((query) => query.id === openedId) ?? null;
  const { setSql, sql } = useSqlDraft(workspace);
  const { history, record } = useSqlHistory(workspace);
  const askCopilot = useAskCopilot();

  const { run, start, stop } = useSqlRun(source, (statement) =>
    record({ dataSource: source.id, ranAt: new Date().toISOString(), sql: statement.sql }),
  );

  const runHint = useHotkeyLabel(RUN);
  const runAllHint = useHotkeyLabel(RUN_ALL);
  const formatHint = useHotkeyLabel(FORMAT);
  const running = run.phase === "running";
  const blank = sql.trim() === "";

  const runAndPoint = async (statements: readonly SqlStatement[]) => {
    const settled = await start({ document: sql, statements });

    if (settled?.phase === "failed" && settled.location !== null) {
      editor.current?.pointAt(settled.location.offset);
    }
  };

  const runHere = () => {
    const statement = statementAt(sql, editor.current?.selection() ?? { from: 0, to: 0 });
    void runAndPoint(statement ? [statement] : []);
  };

  const runAll = () => {
    void runAndPoint(statementsOf(sql));
  };

  const format = () => {
    const selection = editor.current?.selection();

    if (!selection || blank) {
      return;
    }

    const whole = selection.from === selection.to;
    const from = whole ? 0 : Math.min(selection.from, selection.to);
    const to = whole ? sql.length : Math.max(selection.from, selection.to);
    const formatted = formatSql(sql.slice(from, to));

    if (formatted.ok) {
      editor.current?.replace(from, to, formatted.sql);
    } else {
      toast.error("Can't format this SQL", { description: formatted.reason });
    }
  };

  useHotkey(FORMAT, format, { ignoreInputs: false });

  const openText = (text: string, dataSource: string) => {
    setSql(text);

    if (sources.some((candidate) => candidate.id === dataSource)) {
      setPicked(dataSource);
    }
  };

  const openSaved = (query: SavedQuery) => {
    setOpenedId(query.id);
    openText(query.sql, query.dataSource);
  };

  const shown = run.phase === "done" ? run.answers.at(-1) : undefined;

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
          <SavedQueriesMenu onOpen={openSaved} />
          <SqlHistoryMenu
            history={history}
            sources={sources}
            onOpen={(entry) => {
              setOpenedId(null);
              openText(entry.sql, entry.dataSource);
            }}
          />
          <span className="text-xs text-muted-foreground">Read-only · stops after 30 s</span>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <HintedButton label="Format" hint={formatHint}>
              <Button variant="outline" disabled={blank} onClick={format}>
                <WandSparklesIcon />
                Format
              </Button>
            </HintedButton>
            <Button variant="outline" disabled={blank} onClick={() => setSaving(true)}>
              <BookmarkPlusIcon />
              Save
            </Button>
            <ExportMenu
              disabled={shown === undefined || shown.result.rows.length === 0}
              progress={null}
              onExport={(exportFormat) => {
                if (shown && run.phase === "done") {
                  downloadTable(
                    {
                      columns: shown.result.columns.map((column) => column.name),
                      rows: shown.result.rows,
                    },
                    exportFormat,
                    `${run.target.source.name} query`,
                  );
                }
              }}
            />
            <HintedButton label="Run every statement, one at a time" hint={runAllHint}>
              <Button variant="outline" disabled={running || blank} onClick={runAll}>
                <ListOrderedIcon />
                Run all
              </Button>
            </HintedButton>
            {running ? (
              <Button variant="destructive" onClick={stop}>
                <SquareIcon className="fill-current" />
                Stop
              </Button>
            ) : (
              <Button disabled={blank} onClick={runHere}>
                <PlayIcon />
                Run
                <Kbd className="bg-primary-foreground/15 text-primary-foreground">{runHint}</Kbd>
              </Button>
            )}
          </div>
        </div>
        {opened ? (
          <p className="text-xs text-muted-foreground">
            Opened <span className="font-medium text-foreground">{opened.name}</span> ·{" "}
            {savedQueryLayer(opened)}
          </p>
        ) : null}
        <div
          className={`${EDITOR_HEIGHT} max-h-[40dvh] min-h-32 resize-y overflow-hidden rounded-md border border-input font-mono text-sm shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30`}
        >
          <SqlEditor
            ref={editor}
            completion={completion}
            value={sql}
            onChange={setSql}
            onRun={runHere}
            onRunAll={runAll}
          />
        </div>
        <RunStatus
          run={run}
          onAsk={askCopilot ? (failed) => askCopilot(copilotPromptOf(failed)) : null}
        />
      </div>
      <RunResult run={run} />
      {saving ? (
        <SaveQueryDialog
          key={opened?.id ?? "new"}
          open
          dataSource={source.id}
          opened={opened}
          sql={sql}
          onOpenChange={setSaving}
          onSaved={(query) => setOpenedId(query.id)}
        />
      ) : null}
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
