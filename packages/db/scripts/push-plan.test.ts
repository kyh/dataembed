import assert from "node:assert/strict";
import { test } from "node:test";

import { planOf, reportOf } from "./push-plan.ts";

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
  table: "agent_session",
  ...fill,
});

interface PrintedStatement {
  column?: ReturnType<typeof column>;
  index?: { name: string; table: string };
  table?: { name: string };
  type: string;
}

interface PrintedQuestion {
  entity: string[];
  kind: string;
  type: string;
}

/** What drizzle-kit's dry run prints as its last line. */
type Printed =
  | { status: "no_changes" }
  | { statements: PrintedStatement[]; status: "ok" }
  | { status: "missing_hints"; unresolved: PrintedQuestion[] };

const plan = (printed: Printed) => planOf(reportOf(JSON.stringify(printed)));

const ok = (...statements: PrintedStatement[]) => plan({ statements, status: "ok" });

test("a push that only adds is applied, named statement by statement", () => {
  assert.deepEqual(
    ok(
      { table: { name: "thread_event" }, type: "create_table" },
      { column: column({ default: "now()", notNull: true }), type: "add_column" },
      { index: { name: "thread_event_created_idx", table: "thread_event" }, type: "create_index" },
      { type: "alter_enum" },
    ),
    {
      kind: "apply",
      statements: [
        "create_table thread_event",
        "add_column agent_session.started_at",
        "create_index thread_event.thread_event_created_idx",
        "alter_enum (unnamed)",
      ],
    },
  );
  assert.deepEqual(plan({ status: "no_changes" }), { kind: "unchanged" });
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
  const table = { entity: ["public", "thread_event"], kind: "table", type: "rename_or_create" };
  assert.deepEqual(plan({ status: "missing_hints", unresolved: [table] }), {
    hints: [{ entity: ["public", "thread_event"], kind: "table", type: "create" }],
    kind: "answer",
  });
  const loss = { entity: ["public", "legacy"], kind: "table", type: "confirm_data_loss" };
  assert.deepEqual(plan({ status: "missing_hints", unresolved: [table, loss] }), {
    kind: "refuse",
    reasons: ["confirm_data_loss table public.legacy"],
  });
});

test("a dry run that answered nothing readable is refused", () => {
  assert.equal(planOf(reportOf("Error: connect ECONNREFUSED")).kind, "refuse");
  assert.equal(planOf(reportOf('noise\n{"status":"ok","statements":"?"}')).kind, "refuse");
  assert.deepEqual(planOf(reportOf('Reading config\n{"status":"no_changes"}\n')), {
    kind: "unchanged",
  });
});
