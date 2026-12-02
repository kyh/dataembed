"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { SavedQuery } from "@repo/contract/saved-query/saved-query-schema";
import type { ErrorLocation } from "@repo/contract/sql/error-location";
import { errorLocation, locationAt } from "@repo/contract/sql/error-location";
import type {
  SqlAssistInput,
  SqlAssistTask,
  SqlExplainResult,
} from "@repo/contract/sql/sql-schema";
import { sqlErrorData } from "@repo/contract/sql/sql-schema";
import type { SqlStatement } from "@repo/contract/sql/sql-statements";
import { statementAt, statementsOf } from "@repo/contract/sql/sql-statements";
import { statementKind } from "@repo/contract/sql/statement-kind";
import { useHotkey } from "@tanstack/react-hotkeys";
import { mutationOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import type { RefObject } from "react";
import { toast } from "sonner";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useAskCopilot } from "#/components/beside/use-ask-copilot.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";

import { SaveQueryDialog } from "./save-query-dialog.tsx";
import { savedQueryLayer } from "./saved-queries-menu.tsx";
import type { SqlEditTarget, SqlProposal } from "./sql-ai.tsx";
import { AiPrompt, SqlDiff } from "./sql-ai.tsx";
import { SqlCodeDialog } from "./sql-code-dialog.tsx";
import type { SqlEditorHandle } from "./sql-editor.tsx";
import { formatSql } from "./sql-format.ts";
import { SqlPlan } from "./sql-plan.tsx";
import { RunResult, RunStatus, settledOf, SqlErrorNotice } from "./sql-run-view.tsx";
import { SqlEditorActions, SqlToolbar } from "./sql-toolbar.tsx";
import type { SqlToolbarActions, SqlToolbarState } from "./sql-toolbar.tsx";
import { confirmWrites } from "./sql-write-confirm.tsx";
import type { SqlHistoryEntry } from "./use-sql-history.ts";
import type { SqlLogEntry } from "./use-sql-log.ts";
import type { SqlRun, SqlRunFailed, SqlRunMode } from "./use-sql-run.ts";
import { useSqlRun } from "./use-sql-run.ts";
import type { SqlTab, SqlTabsAction } from "./use-sql-tabs.ts";

export const EDITOR_HEIGHT = "h-52";

const SqlEditor = dynamic(
  async () => {
    const { SqlEditor: Editor } = await import("./sql-editor.tsx");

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

interface Sent<T> {
  input: T & { workspace: string };
  signal: AbortSignal;
}

const completeOptions = mutationOptions<{ sql: string }, Error, Sent<SqlAssistInput>>({
  meta: { errorToast: false },
  mutationFn: async ({ input, signal }) => await orpc.sql.assist.call(input, { signal }),
  mutationKey: orpc.sql.assist.mutationKey(),
});

type PlanView =
  | { kind: "none" }
  | { analyze: boolean; kind: "planning" }
  | { kind: "plan"; plan: SqlExplainResult }
  | { kind: "failed"; location: ErrorLocation | null; message: string };

const planFailure = (error: Error, document: string, statement: SqlStatement) => {
  const { data } = sqlErrorData.safeParse("data" in error ? error.data : null);

  const inStatement =
    data !== undefined &&
    data.position !== undefined &&
    data.position !== null &&
    data.position !== 0
      ? errorLocation(statement.sql, data.position)
      : null;

  return {
    kind: "failed",
    location:
      inStatement === null ? null : locationAt(document, statement.from + inStatement.offset),
    message: error.message,
  } satisfies PlanView;
};

type Logged = (entry: Omit<SqlLogEntry, "at" | "dataSource">) => void;

const usePlan = (source: DataSource, logged: Logged) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [plan, setPlan] = useState<PlanView>({ kind: "none" });

  const explain = async (document: string, statement: SqlStatement, analyze: boolean) => {
    setPlan({ analyze, kind: "planning" });
    const started = performance.now();

    const log = (outcome: SqlLogEntry["outcome"], rows: number | null) => {
      logged({
        durationMs: Math.round(performance.now() - started),
        outcome,
        rows,
        sql: `EXPLAIN${analyze ? " ANALYZE" : ""} ${statement.sql}`,
        via: "explain",
      });
    };

    try {
      const answer = await queryClient.query({
        ...orpc.sql.explain.queryOptions({
          input: { analyze, dataSource: source.id, sql: statement.sql, workspace },
        }),
        staleTime: 0,
      });

      log("ran", answer.nodes.length);
      setPlan({ kind: "plan", plan: answer });
    } catch (error) {
      log("failed", null);
      const failure = error instanceof Error ? error : new Error("The plan didn't come back.");
      setPlan(planFailure(failure, document, statement));
    }
  };

  return {
    clear: () => {
      setPlan({ kind: "none" });
    },
    explain,
    plan,
  };
};

const PlanNotice = ({ plan }: { plan: PlanView }) => {
  if (plan.kind === "planning") {
    return (
      <output className="block text-xs text-muted-foreground">
        {plan.analyze ? "Running it to time the plan…" : "Planning…"}
      </output>
    );
  }

  return plan.kind === "failed" ? (
    <SqlErrorNotice location={plan.location} message={plan.message} onAsk={null} onFix={null} />
  ) : null;
};

interface AiEdits {
  editor: RefObject<SqlEditorHandle | null>;
  source: DataSource;
  sql: string;
}

const useAiEdits = ({ editor, source, sql }: AiEdits) => {
  const workspace = useWorkspaceSlug();
  const [prompting, setPrompting] = useState<SqlEditTarget | null>(null);
  const [proposal, setProposal] = useState<SqlProposal | null>(null);
  const assist = useMutation(orpc.sql.assist.mutationOptions());

  const propose = (task: SqlAssistTask, title: string, range: { from: number; to: number }) => {
    assist.mutate(
      { dataSource: source.id, task, workspace },
      {
        onSuccess: ({ sql: after }) => {
          setPrompting(null);
          setProposal({ ...range, after, before: sql.slice(range.from, range.to), title });
        },
      },
    );
  };

  const edit = () => {
    const selection = editor.current?.selection() ?? { from: 0, to: 0 };
    const whole = selection.from === selection.to;
    const from = whole ? 0 : Math.min(selection.from, selection.to);
    const to = whole ? sql.length : Math.max(selection.from, selection.to);
    setProposal(null);
    setPrompting({ from, text: sql.slice(from, to), to, whole });
  };

  const fix = ({ message, statement }: SqlRunFailed) => {
    propose({ error: message, kind: "fix", sql: statement.sql }, "Fix with AI", {
      from: statement.from,
      to: statement.from + statement.sql.length,
    });
  };

  const panel = (
    <>
      {prompting ? (
        <AiPrompt
          busy={assist.isPending}
          target={prompting}
          onCancel={() => {
            setPrompting(null);
          }}
          onSubmit={(instruction) => {
            propose({ instruction, kind: "edit", sql: prompting.text }, "Edit with AI", prompting);
          }}
        />
      ) : null}
      {proposal ? (
        <SqlDiff
          proposal={proposal}
          onReject={() => {
            setProposal(null);
          }}
          onAccept={() => {
            editor.current?.replace(proposal.from, proposal.to, proposal.after);
            setProposal(null);
          }}
        />
      ) : null}
    </>
  );

  return { edit, fix, panel };
};

const useGhost = (source: DataSource, on: boolean) => {
  const workspace = useWorkspaceSlug();
  const complete = useMutation(completeOptions);

  return on
    ? async (before: string, after: string, signal: AbortSignal) => {
        const answer = await complete.mutateAsync({
          input: { dataSource: source.id, task: { after, before, kind: "complete" }, workspace },
          signal,
        });

        return answer.sql;
      }
    : null;
};

const formatIn = (editor: SqlEditorHandle | null, sql: string) => {
  const selection = editor?.selection();

  if (!selection || sql.trim() === "") {
    return;
  }

  const whole = selection.from === selection.to;
  const from = whole ? 0 : Math.min(selection.from, selection.to);
  const to = whole ? sql.length : Math.max(selection.from, selection.to);
  const formatted = formatSql(sql.slice(from, to));

  if (formatted.ok) {
    editor?.replace(from, to, formatted.sql);
  } else {
    toast.error("Can't format this SQL", { description: formatted.reason });
  }
};

const shownAnswer = (run: SqlRun, picked: { index: number; runId: number } | null) => {
  const settled = settledOf(run);

  if (settled === null) {
    return { index: -1, settled, shown: null };
  }

  const index = picked?.runId === settled.id ? picked.index : settled.answers.length - 1;
  const answer = settled.answers.at(index);

  return {
    index,
    settled,
    shown: answer ? { answer, sourceName: settled.target.source.name } : null,
  };
};

const TabDialogs = ({
  coding,
  dataSource,
  onCoding,
  onSaved,
  onSaving,
  opened,
  saving,
  sql,
}: {
  coding: string | null;
  dataSource: string;
  onCoding: (sql: string | null) => void;
  onSaved: (query: SavedQuery) => void;
  onSaving: (open: boolean) => void;
  opened: SavedQuery | null;
  saving: boolean;
  sql: string;
}) => (
  <>
    {saving ? (
      <SaveQueryDialog
        key={opened?.id ?? "new"}
        open
        dataSource={dataSource}
        opened={opened}
        sql={sql}
        onOpenChange={onSaving}
        onSaved={onSaved}
      />
    ) : null}
    {coding === null ? null : (
      <SqlCodeDialog
        sql={coding}
        onOpenChange={(open) => {
          onCoding(open ? coding : null);
        }}
      />
    )}
  </>
);

interface TabPanelProps {
  active: boolean;
  aiOn: boolean;
  dispatch: (action: SqlTabsAction) => void;
  ghostOn: boolean;
  history: readonly SqlHistoryEntry[];
  onBusy: (busy: boolean) => void;
  onLog: () => void;
  onOpenHistory: (entry: SqlHistoryEntry) => void;
  onOpenSaved: (query: SavedQuery) => void;
  onSent: (entry: SqlLogEntry) => void;
  sources: readonly [DataSource, ...DataSource[]];
  tab: SqlTab;
}

/** One query tab: its editor, toolbar, run, plan and AI, kept while the tab is open. */
export const SqlTabBody = ({
  active,
  aiOn,
  dispatch,
  ghostOn,
  history,
  onBusy,
  onLog,
  onOpenHistory,
  onOpenSaved,
  onSent,
  sources,
  tab,
}: TabPanelProps) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const editor = useRef<SqlEditorHandle>(null);
  const [picked, setPicked] = useState<{ index: number; runId: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [coding, setCoding] = useState<string | null>(null);
  const [first] = sources;
  const source = sources.find((candidate) => candidate.id === tab.dataSource) ?? first;
  const { sql } = tab;

  const { data: completion } = useQuery({
    ...orpc.dataSources.tables.queryOptions({ input: { dataSource: source.id, workspace } }),
    enabled: active,
  });

  const saved = useQuery(orpc.savedQueries.list.queryOptions({ input: { workspace } })).data;
  const opened = saved?.queries.find((query) => query.id === tab.savedQueryId) ?? null;
  const askCopilot = useAskCopilot();

  const logged: Logged = (entry) => {
    onSent({ ...entry, at: new Date().toISOString(), dataSource: source.name });
  };

  const { run, start, stop } = useSqlRun(source, logged);
  const plans = usePlan(source, logged);
  const ai = useAiEdits({ editor, source, sql });
  const ghost = useGhost(source, aiOn && ghostOn && active);
  const running = run.phase === "running";

  const change = (changed: Extract<SqlTabsAction, { kind: "change" }>["change"]) => {
    dispatch({ change: changed, id: tab.id, kind: "change" });
  };

  const runStatements = async (statements: readonly SqlStatement[], mode: SqlRunMode) => {
    if (statements.length === 0 || running) {
      return;
    }

    const input = { dataSource: source.id, workspace };

    if (!(await confirmWrites(queryClient, input, statements, mode === "transaction"))) {
      return;
    }

    plans.clear();
    onBusy(true);
    const settled = await start({ document: sql, mode, statements });
    onBusy(false);

    if (settled?.phase === "failed" && settled.location !== null) {
      editor.current?.pointAt(settled.location.offset);
    }
  };

  const statementHere = () => statementAt(sql, editor.current?.selection() ?? { from: 0, to: 0 });

  const runHere = () => {
    const statement = statementHere();
    void runStatements(statement ? [statement] : [], "each");
  };

  const runAll = () => {
    const statements = statementsOf(sql);
    const writes = statements.some((each) => statementKind(each.sql).class !== "read");
    void runStatements(statements, tab.transaction && writes ? "transaction" : "each");
  };

  const format = () => {
    formatIn(editor.current, sql);
  };

  const failed = run.phase === "failed" ? run : null;

  const fixFailed = () => {
    if (failed === null) {
      return false;
    }

    ai.fix(failed);

    return true;
  };

  useHotkey(SHORTCUTS.formatQuery, format, { enabled: active, ignoreInputs: false });

  useHotkey(
    SHORTCUTS.fixQueryWithAi,
    () => {
      if (failed) {
        ai.fix(failed);
      }
    },
    {
      enabled: active && aiOn && failed !== null,
      ignoreInputs: false,
    },
  );

  const { index, shown } = shownAnswer(run, picked);
  const settledId = settledOf(run)?.id ?? null;

  const toolbarState: SqlToolbarState = {
    blank: sql.trim() === "",
    history,
    running,
    shown,
    source,
    sources,
    tabId: tab.id,
    transaction: tab.transaction,
  };

  const toolbarActions: SqlToolbarActions = {
    code: () => {
      setCoding(statementHere()?.sql ?? null);
    },
    editWithAi: aiOn ? ai.edit : null,
    explain: (analyze) => {
      const statement = statementHere();

      if (statement) {
        void plans.explain(sql, statement, analyze);
      }
    },
    format,
    log: onLog,
    openHistory: onOpenHistory,
    openSaved: onOpenSaved,
    pickSource: (dataSource) => {
      change({ dataSource });
    },
    runAll,
    runHere,
    save: () => {
      setSaving(true);
    },
    setTransaction: (transaction) => {
      change({ transaction });
    },
    stop,
  };

  return (
    <div hidden={!active} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-2 py-3 ps-6 pe-3.5 max-md:px-3">
        <SqlToolbar state={toolbarState} actions={toolbarActions} />
        {opened ? (
          <p className="text-xs text-muted-foreground">
            Opened <span className="font-medium text-foreground">{opened.name}</span> ·{" "}
            {savedQueryLayer(opened)}
          </p>
        ) : null}
        {ai.panel}
        <div
          className={`${EDITOR_HEIGHT} flex max-h-[50dvh] min-h-40 resize-y flex-col overflow-hidden rounded-md border bg-field font-mono text-sm transition-colors focus-within:border-foreground/25`}
        >
          <div className="min-h-0 flex-1">
            <SqlEditor
              ref={editor}
              completion={completion}
              ghost={ghost}
              value={sql}
              onChange={(text) => {
                change({ sql: text });
              }}
              onEditWithAi={aiOn ? ai.edit : null}
              onFixWithAi={aiOn ? fixFailed : null}
              onRun={runHere}
              onRunAll={runAll}
            />
          </div>
          <SqlEditorActions state={toolbarState} actions={toolbarActions} />
        </div>
        <RunStatus
          run={run}
          onAsk={
            askCopilot
              ? (refused) => {
                  askCopilot(copilotPromptOf(refused));
                }
              : null
          }
          onFix={aiOn ? ai.fix : null}
        />
        <PlanNotice plan={plans.plan} />
      </div>
      {plans.plan.kind === "plan" ? (
        <SqlPlan plan={plans.plan.plan} sourceName={source.name} />
      ) : (
        <RunResult
          run={run}
          picked={index}
          onPick={(next) => {
            if (settledId !== null) {
              setPicked({ index: next, runId: settledId });
            }
          }}
        />
      )}
      <TabDialogs
        coding={coding}
        dataSource={source.id}
        opened={opened}
        saving={saving}
        sql={sql}
        onCoding={setCoding}
        onSaved={(query) => {
          change({ savedQueryId: query.id });
          dispatch({ id: tab.id, kind: "rename", name: query.name });
        }}
        onSaving={setSaving}
      />
    </div>
  );
};
