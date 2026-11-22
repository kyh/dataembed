import assert from "node:assert/strict";
import { test } from "node:test";

import type { MissingHint } from "drizzle-kit/cli";

import type { PushMode } from "./push-plan.ts";
import { planOf } from "./push-plan.ts";

interface ColumnFill {
  default?: string;
  generated?: { type: string };
  identity?: { type: string };
  notNull?: boolean;
}

const column = (fill: ColumnFill = {}) => ({
  default: null,
  generated: null,
  identity: null,
  name: "started_at",
  notNull: false,
  table: "agent_sessions",
  ...fill,
});

interface ExplainedStatement {
  column?: ReturnType<typeof column>;
  index?: { name: string; table: string };
  table?: { name: string };
  type: string;
}

const explained = (statements: ExplainedStatement[], mode: PushMode = "guarded") => {
  const result = { dialect: "postgresql", statements, status: "ok" as const };

  return planOf(result, mode);
};

const ok = (...statements: ExplainedStatement[]) => explained(statements);

const asked = (unresolved: MissingHint[], mode: PushMode = "guarded") =>
  planOf({ status: "missing_hints", unresolved }, mode);

const create: MissingHint = {
  entity: ["public", "thread_events"],
  kind: "table",
  type: "rename_or_create",
};

const loss: MissingHint = {
  entity: ["public", "legacy"],
  kind: "table",
  reason: "non_empty",
  type: "confirm_data_loss",
};

test("a push that only adds is applied, named statement by statement", () => {
  assert.deepEqual(
    ok(
      { table: { name: "thread_events" }, type: "create_table" },
      { column: column({ default: "now()", notNull: true }), type: "add_column" },
      {
        index: { name: "thread_events_created_at_index", table: "thread_events" },
        type: "create_index",
      },
      { type: "alter_enum" },
    ),
    {
      kind: "apply",
      statements: [
        "create_table thread_events",
        "add_column agent_sessions.started_at",
        "create_index thread_events.thread_events_created_at_index",
        "alter_enum (unnamed)",
      ],
    },
  );
  assert.deepEqual(planOf({ dialect: "postgresql", status: "no_changes" }, "guarded"), {
    kind: "unchanged",
  });
});

test("anything that drops, renames or changes is the owner's", () => {
  for (const type of [
    "drop_table",
    "drop_column",
    "rename_column",
    "alter_column",
    "recreate_enum",
    "alter_add_column_not_null",
    "alter_rls",
    "move_table",
  ]) {
    const refused = ok({ table: { name: "legacy" }, type }, { type: "create_table" });
    assert.deepEqual(refused, { kind: "refuse", reasons: [`${type} legacy: not an addition`] });
  }
});

test("a NOT NULL column with nothing to fill existing rows is refused", () => {
  assert.equal(ok({ column: column({ notNull: true }), type: "add_column" }).kind, "refuse");

  const fills: ColumnFill[] = [
    { default: "0" },
    { identity: { type: "always" } },
    { generated: { type: "stored" } },
  ];

  for (const fill of fills) {
    const added = ok({ column: column({ ...fill, notNull: true }), type: "add_column" });
    assert.equal(added.kind, "apply", JSON.stringify(fill));
  }
});

test("a create-or-rename question is answered create; a data loss is refused", () => {
  assert.deepEqual(asked([create]), {
    created: ["table public.thread_events"],
    hints: [{ entity: ["public", "thread_events"], kind: "table", type: "create" }],
    kind: "answer",
    losses: [],
  });
  assert.deepEqual(asked([create, loss]), {
    kind: "refuse",
    reasons: ["confirm_data_loss table public.legacy"],
  });
});

test("unguarded, the owner's push takes it all, naming what a guarded one refuses", () => {
  const statements = [
    { table: { name: "legacy" }, type: "drop_table" },
    { column: column({ notNull: true }), type: "add_column" },
    { table: { name: "thread_events" }, type: "create_table" },
  ];

  assert.deepEqual(explained(statements, "unguarded"), {
    kind: "apply",
    statements: [
      "drop_table legacy: not an addition",
      "add_column agent_sessions.started_at: NOT NULL with no default",
      "create_table thread_events",
    ],
  });
});

test("unguarded, a data loss is confirmed with only the question's own fields, and named", () => {
  const retyped: MissingHint = {
    entity: ["public", "agent_sessions", "title"],
    kind: "column",
    reason: "type_change",
    reason_details: { from: "text", to: "integer" },
    type: "confirm_data_loss",
  };

  assert.deepEqual(asked([create, loss, retyped], "unguarded"), {
    created: ["table public.thread_events"],
    hints: [
      { entity: ["public", "thread_events"], kind: "table", type: "create" },
      { entity: ["public", "legacy"], kind: "table", type: "confirm_data_loss" },
      { entity: ["public", "agent_sessions", "title"], kind: "column", type: "confirm_data_loss" },
    ],
    kind: "answer",
    losses: [
      "table public.legacy (it has rows)",
      "column public.agent_sessions.title (text to integer)",
    ],
  });
});

test("a dry run that failed or listed nothing it can read fails in both modes", () => {
  for (const mode of ["guarded", "unguarded"] as const) {
    const refused = { error: { code: "connection_refused", message: "ECONNREFUSED" } };
    assert.deepEqual(planOf({ ...refused, status: "error" }, mode), {
      kind: "fail",
      reason: "ECONNREFUSED",
    });
    assert.deepEqual(planOf({ dialect: "postgresql", status: "ok" }, mode), {
      kind: "fail",
      reason: "drizzle-kit's dry run listed no statements",
    });
  }
});
