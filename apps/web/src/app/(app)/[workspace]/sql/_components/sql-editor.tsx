"use client";

import { useStableCallback } from "@base-ui/utils/useStableCallback";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { SourceTables } from "@repo/contract/data-source/data-source-schema";
import type { EditorSelection } from "@repo/contract/sql/sql-statements";
import CodeMirror, { EditorView, keymap, oneDark, Prec } from "@uiw/react-codemirror";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useTheme } from "next-themes";
import { useImperativeHandle, useMemo, useRef } from "react";
import type { Ref } from "react";

import { SHORTCUTS } from "#/lib/shortcuts.ts";

import { POSTGRES_WORDS } from "./ghost-offer.ts";
import type { CompleteAt } from "./ghost-text.ts";
import { ghostText } from "./ghost-text.ts";

export interface SqlEditorHandle {
  /** Focuses the editor on the character at `offset` (UTF-16 units), or the end if it's past it. */
  pointAt: (offset: number) => void;
  /** Replaces `from`–`to` with `text` as one edit, which Undo takes back, the caret after it. */
  replace: (from: number, to: number, text: string) => void;
  /** The main selection, or the caret; at the start before the editor loads. */
  selection: () => EditorSelection;
}

const surface = (dark: boolean) =>
  EditorView.theme(
    {
      "&": { backgroundColor: "transparent", color: "var(--foreground)" },
      "&.cm-focused": { outline: "none" },
      ".cm-gutters": {
        backgroundColor: "transparent",
        borderRight: "1px solid var(--border)",
        color: "var(--subtle-foreground)",
      },
      ".cm-activeLineGutter": { backgroundColor: "var(--fill-selected)" },
      ".cm-placeholder": { color: "var(--subtle-foreground)" },
      ".cm-scroller": { fontFamily: "inherit" },
    },
    { dark },
  );

const LIGHT = surface(false);
const DARK = [surface(true), oneDark];

const segment = (name: string) => name.replaceAll(".", String.raw`\.`);

const namespaceOf = (tables: SourceTables["tables"]) =>
  Object.fromEntries(
    [...Map.groupBy(tables, (table) => table.schema)].map(([schema, inSchema]) => [
      segment(schema),
      Object.fromEntries(inSchema.map((table) => [segment(table.name), table.columns])),
    ]),
  );

const wordsOf = (completion: SourceTables | undefined) => {
  const names = (completion?.tables ?? []).flatMap((table) => [
    table.schema,
    table.name,
    ...table.columns,
  ]);

  const words = new Set([...POSTGRES_WORDS, ...names.map((name) => name.toUpperCase())]);

  return (word: string) => words.has(word.toUpperCase());
};

const SUGGEST_KEY = SHORTCUTS.suggestQuery.defaultHotkey.replaceAll("+", "-");

const BASIC_SETUP = { foldGutter: false, highlightActiveLine: false };

const modKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey
    ? event.key.toLowerCase()
    : null;

const bound = ({ defaultHotkey }: { defaultHotkey: string }, action: () => void) => ({
  key: defaultHotkey.replaceAll("+", "-"),
  run: () => {
    action();

    return true;
  },
});

/**
 * CodeMirror with Postgres's SQL, completing the source's tables and columns. In the browser only
 * (loaded with `next/dynamic`), so it opens on the stored draft. Tab leaves it, as it would a
 * textarea, unless ghost text shows, which it takes; ⌥\ / Alt+\ asks for ghost text at once;
 * ⌘↵ / Ctrl+↵ runs, ⇧⌘↵ / Shift+Ctrl+↵ runs everything; ⌘K / Ctrl+K here edits with AI rather
 * than opening the command menu.
 */
export const SqlEditor = ({
  completion,
  ghost = null,
  onChange,
  onEditWithAi = null,
  onFixWithAi = null,
  onRun,
  onRunAll,
  ref,
  value,
}: {
  /** Until it loads, keywords alone complete. */
  completion: SourceTables | undefined;
  /** Asks for ghost text after a pause in typing, or at once on its shortcut; null asks nothing. */
  ghost?: CompleteAt | null;
  onChange: (text: string) => void;
  onEditWithAi?: (() => void) | null;
  /** True when there was a failed statement to fix; otherwise ⌘I keeps CodeMirror's own binding. */
  onFixWithAi?: (() => boolean) | null;
  onRun: () => void;
  onRunAll: () => void;
  ref: Ref<SqlEditorHandle>;
  value: string;
}) => {
  const { resolvedTheme } = useTheme();
  const editor = useRef<ReactCodeMirrorRef>(null);
  const change = useStableCallback(onChange);
  const run = useStableCallback(onRun);
  const runAll = useStableCallback(onRunAll);

  const editWithAi = useStableCallback(() => {
    onEditWithAi?.();

    return true;
  });

  const fixWithAi = useStableCallback(() => onFixWithAi?.() ?? false);

  const complete = useStableCallback<CompleteAt>(async (before, after, signal) =>
    ghost === null ? await Promise.resolve("") : await ghost(before, after, signal),
  );

  const ghostOn = ghost !== null;
  const aiEdits = onEditWithAi !== null;

  useImperativeHandle(
    ref,
    () => ({
      pointAt: (offset) => {
        const view = editor.current?.view;

        if (!view) {
          return;
        }

        const end = view.state.doc.length;
        const anchor = Math.min(offset, end);
        view.dispatch({
          scrollIntoView: true,
          selection: { anchor, head: Math.min(anchor + 1, end) },
        });
        view.focus();
      },
      replace: (from, to, text) => {
        const view = editor.current?.view;

        if (!view) {
          return;
        }

        view.dispatch({
          changes: { from, insert: text, to },
          scrollIntoView: true,
          selection: { anchor: from + text.length },
        });
        view.focus();
      },
      selection: () => {
        const main = editor.current?.view?.state.selection.main;

        return { from: main?.from ?? 0, to: main?.to ?? 0 };
      },
    }),
    [],
  );

  const extensions = useMemo(
    () => [
      sql({
        defaultSchema: completion?.defaultSchema,
        dialect: PostgreSQL,
        schema: completion ? namespaceOf(completion.tables) : undefined,
        upperCaseKeywords: true,
      }),
      Prec.highest(
        keymap.of([bound(SHORTCUTS.runQuery, run), bound(SHORTCUTS.runQueryAll, runAll)]),
      ),
      EditorView.contentAttributes.of({ "aria-label": "Query" }),
      aiEdits
        ? Prec.highest(
            EditorView.domEventHandlers({
              keydown: (event) => {
                const key = modKey(event);
                const consumed = (key === "k" && editWithAi()) || (key === "i" && fixWithAi());

                if (consumed) {
                  event.preventDefault();
                  event.stopPropagation();
                }

                return consumed;
              },
            }),
          )
        : [],
      ghostOn ? ghostText(complete, { isWord: wordsOf(completion), trigger: SUGGEST_KEY }) : [],
    ],
    [aiEdits, completion, complete, editWithAi, fixWithAi, ghostOn, run, runAll],
  );

  return (
    <CodeMirror
      ref={editor}
      basicSetup={BASIC_SETUP}
      className="h-full"
      extensions={extensions}
      height="100%"
      indentWithTab={false}
      placeholder="SELECT * FROM companies LIMIT 10"
      theme={resolvedTheme === "dark" ? DARK : LIGHT}
      value={value}
      onChange={change}
    />
  );
};
