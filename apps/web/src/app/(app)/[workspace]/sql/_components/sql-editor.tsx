"use client";

import { useImperativeHandle, useMemo, useRef } from "react";
import type { Ref } from "react";
import { useStableCallback } from "@base-ui/utils/useStableCallback";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import type { SQLNamespace } from "@codemirror/lang-sql";
import CodeMirror, { EditorView, keymap, oneDark, Prec } from "@uiw/react-codemirror";
import type { ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useTheme } from "next-themes";

import type { SourceTables } from "@repo/contract/object/object-schema";

export interface SqlEditorHandle {
  /** Focuses the editor on the character at `offset` (UTF-16 units), or the end if it's past it. */
  pointAt: (offset: number) => void;
}

/** The box around the editor is the console's: it fills it, with the box's colours and type. */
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

// Before One Dark: of two themes, the one given first wins.
const LIGHT = surface(false);
const DARK = [surface(true), oneDark];

/** lang-sql reads a dot in a name as a step into a schema or table, unless escaped. */
const segment = (name: string) => name.replaceAll(".", String.raw`\.`);

const namespaceOf = (tables: SourceTables["tables"]): SQLNamespace =>
  Object.fromEntries(
    [...Map.groupBy(tables, (table) => table.schema)].map(([schema, inSchema]) => [
      segment(schema),
      Object.fromEntries(inSchema.map((table) => [segment(table.name), table.columns])),
    ]),
  );

const BASIC_SETUP = { foldGutter: false, highlightActiveLine: false };

/**
 * CodeMirror with Postgres's SQL, completing the source's tables and columns. In the browser only
 * (loaded with `next/dynamic`), so it opens on the stored draft. Tab leaves it, as it would a
 * textarea; ⌘↵ / Ctrl+↵ runs.
 */
export const SqlEditor = ({
  completion,
  onChange,
  onRun,
  ref,
  value,
}: {
  /** Until it loads, keywords alone complete. */
  completion: SourceTables | undefined;
  onChange: (text: string) => void;
  onRun: () => void;
  ref: Ref<SqlEditorHandle>;
  value: string;
}) => {
  const { resolvedTheme } = useTheme();
  const editor = useRef<ReactCodeMirrorRef>(null);
  const change = useStableCallback(onChange);
  const run = useStableCallback(onRun);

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
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              run();
              return true;
            },
          },
        ]),
      ),
      EditorView.contentAttributes.of({ "aria-label": "Query" }),
    ],
    [completion, run],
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
