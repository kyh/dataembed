import type { SqlStatement } from "@repo/contract/sql/sql-statements";

/**
 * What a request edits, from `from` to `to` in the tab's text: the selection, or the whole tab.
 * `text` is what was sent to the model.
 */
export interface SqlEditTarget {
  from: number;
  text: string;
  to: number;
  whole: boolean;
}

type SqlAiVia = "edit" | "fix";

/** The tab's AI edit: a prompt open, a request out, or its answer shown as a diff. */
export type SqlAiEdit =
  | { kind: "idle" }
  | { kind: "prompting"; target: SqlEditTarget }
  | { kind: "asking"; target: SqlEditTarget; via: SqlAiVia }
  | { after: string; kind: "proposed"; target: SqlEditTarget; via: SqlAiVia };

export type SqlAiEditEvent =
  | { kind: "prompt"; target: SqlEditTarget }
  | { kind: "ask"; target: SqlEditTarget; via: SqlAiVia }
  | { after: string; kind: "answered" }
  | { kind: "refused" }
  | { kind: "close" };

/**
 * One request at a time: while one is out, nothing opens or asks. An edit is asked only from its
 * prompt, and a refused one goes back to it; an answer lands only on the request that asked. A
 * transition the edit doesn't admit returns the same object.
 */
export const nextAiEdit = (edit: SqlAiEdit, event: SqlAiEditEvent) => {
  switch (event.kind) {
    case "prompt": {
      return edit.kind === "asking"
        ? edit
        : ({ kind: "prompting", target: event.target } satisfies SqlAiEdit);
    }

    case "ask": {
      if (edit.kind === "asking" || (event.via === "edit" && edit.kind !== "prompting")) {
        return edit;
      }

      return { kind: "asking", target: event.target, via: event.via } satisfies SqlAiEdit;
    }

    case "answered": {
      return edit.kind === "asking"
        ? ({
            after: event.after,
            kind: "proposed",
            target: edit.target,
            via: edit.via,
          } satisfies SqlAiEdit)
        : edit;
    }

    case "refused": {
      if (edit.kind !== "asking") {
        return edit;
      }

      return edit.via === "edit"
        ? ({ kind: "prompting", target: edit.target } satisfies SqlAiEdit)
        : ({ kind: "idle" } satisfies SqlAiEdit);
    }

    case "close": {
      return edit.kind === "idle" ? edit : ({ kind: "idle" } satisfies SqlAiEdit);
    }

    default: {
      return event satisfies never;
    }
  }
};

/** The selection in `sql`, or the whole of it when nothing is selected. */
export const editTargetOf = (sql: string, selection: { from: number; to: number }) => {
  const whole = selection.from === selection.to;
  const from = whole ? 0 : Math.min(selection.from, selection.to);
  const to = whole ? sql.length : Math.max(selection.from, selection.to);

  return { from, text: sql.slice(from, to), to, whole } satisfies SqlEditTarget;
};

/** A failed statement, where it stood in the text that ran. */
export const fixTargetOf = (statement: SqlStatement) =>
  ({
    from: statement.from,
    text: statement.sql,
    to: statement.from + statement.sql.length,
    whole: false,
  }) satisfies SqlEditTarget;

/** Whether `sql` still holds the target's text where it was, so its answer can replace it. */
export const targetHolds = (sql: string, { from, text, to, whole }: SqlEditTarget) =>
  whole ? sql === text : sql.slice(from, to) === text;
