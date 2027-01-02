"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { SavedQuery } from "@repo/contract/saved-query/saved-query-schema";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { ItemSelect } from "@repo/ui/components/item-select";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import {
  BookmarkPlusIcon,
  BracesIcon,
  ChevronDownIcon,
  ListOrderedIcon,
  NetworkIcon,
  PlayIcon,
  ScrollTextIcon,
  SparklesIcon,
  SquareIcon,
  WandSparklesIcon,
} from "lucide-react";

import { ExportMenu } from "#/components/app/export-menu.tsx";
import { downloadTable } from "#/lib/export-rows.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";

import { SavedQueriesMenu } from "./saved-queries-menu.tsx";
import { SqlHistoryMenu } from "./sql-history-menu.tsx";
import type { SqlHistoryEntry } from "./use-sql-history.ts";
import type { SqlAnswer } from "./use-sql-run.ts";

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

/** What the toolbar does, each the tab's own. */
export interface SqlToolbarActions {
  code: () => void;
  editWithAi: (() => void) | null;
  explain: (analyze: boolean) => void;
  format: () => void;
  log: () => void;
  openHistory: (entry: SqlHistoryEntry) => void;
  openSaved: (query: SavedQuery) => void;
  pickSource: (id: string) => void;
  runAll: () => void;
  runHere: () => void;
  save: () => void;
  stop: () => void;
}

export interface SqlToolbarState {
  blank: boolean;
  history: readonly SqlHistoryEntry[];
  running: boolean;
  shown: { answer: SqlAnswer; sourceName: string } | null;
  source: DataSource;
  sources: readonly DataSource[];
}

const ExportShown = ({ shown }: Pick<SqlToolbarState, "shown">) => (
  <ExportMenu
    disabled={shown === null || shown.answer.result.rows.length === 0}
    progress={null}
    onExport={(exportFormat) => {
      if (shown) {
        downloadTable(
          {
            columns: shown.answer.result.columns.map((column) => column.name),
            rows: shown.answer.result.rows,
          },
          exportFormat,
          `${shown.sourceName} query`,
        );
      }
    }}
  />
);

const ExplainMenu = ({
  disabled,
  explain,
}: {
  disabled: boolean;
  explain: (analyze: boolean) => void;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="ghost" disabled={disabled} />}>
      <NetworkIcon data-icon="inline-start" />
      Explain
      <ChevronDownIcon data-icon="inline-end" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem
        onClick={() => {
          explain(false);
        }}
      >
        Explain: the plan, estimated
      </DropdownMenuItem>
      <DropdownMenuItem
        onClick={() => {
          explain(true);
        }}
      >
        Explain analyze: run a read and time each step
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

const RunButtons = ({ actions, state }: { actions: SqlToolbarActions; state: SqlToolbarState }) => {
  const runHint = useHotkeyLabel(SHORTCUTS.runQuery.defaultHotkey);
  const runAllHint = useHotkeyLabel(SHORTCUTS.runQueryAll.defaultHotkey);
  const { runAll, runHere, stop } = actions;

  return (
    <>
      <HintedButton label="Run every statement, in order" hint={runAllHint}>
        <Button variant="secondary" disabled={state.running || state.blank} onClick={runAll}>
          <ListOrderedIcon data-icon="inline-start" />
          Run all
        </Button>
      </HintedButton>
      {state.running ? (
        <Button variant="destructive" onClick={stop}>
          <SquareIcon data-icon="inline-start" className="fill-current" />
          Stop
        </Button>
      ) : (
        <Button disabled={state.blank} onClick={runHere}>
          <PlayIcon data-icon="inline-start" />
          Run
          <Kbd variant="inherit">{runHint}</Kbd>
        </Button>
      )}
    </>
  );
};

/** A tab's controls: its source, saved queries and history, the log, and what runs its SQL. */
export const SqlToolbar = ({
  actions,
  state,
}: {
  actions: SqlToolbarActions;
  state: SqlToolbarState;
}) => {
  const logHint = useHotkeyLabel(SHORTCUTS.queryLog.defaultHotkey);
  const { explain, log, openHistory, openSaved, pickSource } = actions;

  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
      <ItemSelect
        aria-label="Data source"
        className="me-1 min-w-40 data-[size=default]:h-(--control)"
        items={state.sources.map(({ id, name }) => ({ label: name, value: id }))}
        value={state.source.id}
        onValueChange={pickSource}
      />
      <SavedQueriesMenu onOpen={openSaved} />
      <SqlHistoryMenu history={state.history} sources={state.sources} onOpen={openHistory} />
      <HintedButton label="Query log" hint={logHint}>
        <Button variant="ghost" onClick={log}>
          <ScrollTextIcon data-icon="inline-start" />
          Log
        </Button>
      </HintedButton>
      <div className="ms-auto flex flex-wrap items-center gap-x-1 gap-y-2">
        <ExportShown shown={state.shown} />
        <ExplainMenu disabled={state.blank || state.running} explain={explain} />
        <RunButtons actions={actions} state={state} />
      </div>
    </div>
  );
};

/** What changes the editor's text or keeps it, at the editor's foot, with what its SQL may do. */
export const SqlEditorActions = ({
  actions,
  state,
}: {
  actions: SqlToolbarActions;
  state: SqlToolbarState;
}) => {
  const formatHint = useHotkeyLabel(SHORTCUTS.formatQuery.defaultHotkey);
  const editHint = useHotkeyLabel(SHORTCUTS.editQueryWithAi.defaultHotkey);
  const { code, editWithAi, format, save } = actions;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-0.5 border-t bg-background px-1 py-1 font-sans">
      <HintedButton label="Format" hint={formatHint}>
        <Button variant="ghost" size="sm" disabled={state.blank} onClick={format}>
          <WandSparklesIcon data-icon="inline-start" />
          Format
        </Button>
      </HintedButton>
      {editWithAi ? (
        <HintedButton label="Edit the selection, or the tab, with AI" hint={editHint}>
          <Button variant="ghost" size="sm" onClick={editWithAi}>
            <SparklesIcon data-icon="inline-start" />
            Edit with AI
          </Button>
        </HintedButton>
      ) : null}
      <Button variant="ghost" size="sm" disabled={state.blank} onClick={save}>
        <BookmarkPlusIcon data-icon="inline-start" />
        Save
      </Button>
      <Button variant="ghost" size="sm" disabled={state.blank} onClick={code}>
        <BracesIcon data-icon="inline-start" />
        Code
      </Button>
      <span className="ms-auto ps-2 pe-4 text-xs text-subtle-foreground">
        Reads only · stops after 30 s
      </span>
    </div>
  );
};
