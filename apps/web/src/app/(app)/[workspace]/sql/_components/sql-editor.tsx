"use client";

import { useImperativeHandle, useMemo, useRef } from "react";
import type { Ref } from "react";
import { useStableCallback } from "@base-ui/utils/useStableCallback";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import CodeMirror, { EditorView, keymap, oneDark, Prec } from "@uiw/react-codemirror";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useTheme } from "next-themes";

import type { SourceTables } from "@repo/contract/object/object-schema";
import { SHORTCUTS } from "@/lib/shortcuts";

import type { EditorSelection } from "@repo/contract/sql/sql-statements";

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
        color: "var(--muted-foreground)",
      },
      ".cm-placeholder": { color: "var(--muted-foreground)" },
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

const BASIC_SETUP = { foldGutter: false, highlightActiveLine: false };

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
 * textarea; ⌘↵ / Ctrl+↵ runs, ⇧⌘↵ / Shift+Ctrl+↵ runs everything.
 */
export const SqlEditor = ({
  completion,
  onChange,
  onRun,
  onRunAll,
  ref,
  value,
}: {
  /** Until it loads, keywords alone complete. */
  completion: SourceTables | undefined;
  onChange: (text: string) => void;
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
    ],
    [completion, run, runAll],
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
