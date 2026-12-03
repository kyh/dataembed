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
import { Label } from "@repo/ui/components/label";
import { Switch } from "@repo/ui/components/switch";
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

const modeLabelOf = (source: DataSource) =>
  source.accessMode === "read_only" ? "Read-only source" : "Writes ask first";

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
  setTransaction: (on: boolean) => void;
  stop: () => void;
}

export interface SqlToolbarState {
  blank: boolean;
  history: readonly SqlHistoryEntry[];
  running: boolean;
  shown: { answer: SqlAnswer; sourceName: string } | null;
  source: DataSource;
  sources: readonly DataSource[];
  tabId: string;
  transaction: boolean;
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
      <NetworkIcon />
      Explain
      <ChevronDownIcon />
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
        Explain analyze: run it and time each step (a write rolls back)
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

const RunButtons = ({ actions, state }: { actions: SqlToolbarActions; state: SqlToolbarState }) => {
  const runHint = useHotkeyLabel(SHORTCUTS.runQuery.defaultHotkey);
  const runAllHint = useHotkeyLabel(SHORTCUTS.runQueryAll.defaultHotkey);
  const toggle = `transaction-${state.tabId}`;
  const { runAll, runHere, setTransaction, stop } = actions;

  return (
    <>
      <div className="mx-1.5 flex items-center gap-1.5">
        <Switch id={toggle} checked={state.transaction} onCheckedChange={setTransaction} />
        <Label htmlFor={toggle} className="text-xs font-normal text-muted-foreground">
          In one transaction
        </Label>
      </div>
      <HintedButton label="Run every statement, in order" hint={runAllHint}>
        <Button variant="secondary" disabled={state.running || state.blank} onClick={runAll}>
          <ListOrderedIcon />
          Run all
        </Button>
      </HintedButton>
      {state.running ? (
        <Button variant="destructive" onClick={stop}>
          <SquareIcon className="fill-current" />
          Stop
        </Button>
      ) : (
        <Button disabled={state.blank} onClick={runHere}>
          <PlayIcon />
          Run
          <Kbd className="border-current/25 bg-transparent text-inherit opacity-75">{runHint}</Kbd>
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
          <ScrollTextIcon />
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

/** What changes the editor's text or keeps it, at the editor's foot, with how its source runs a write. */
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
          <WandSparklesIcon />
          Format
        </Button>
      </HintedButton>
      {editWithAi ? (
        <HintedButton label="Edit the selection, or the tab, with AI" hint={editHint}>
          <Button variant="ghost" size="sm" onClick={editWithAi}>
            <SparklesIcon />
            Edit with AI
          </Button>
        </HintedButton>
      ) : null}
      <Button variant="ghost" size="sm" disabled={state.blank} onClick={save}>
        <BookmarkPlusIcon />
        Save
      </Button>
      <Button variant="ghost" size="sm" disabled={state.blank} onClick={code}>
        <BracesIcon />
        Code
      </Button>
      <span className="ms-auto ps-2 pe-4 text-xs text-subtle-foreground">
        {modeLabelOf(state.source)} · stops after 30 s
      </span>
    </div>
  );
};
