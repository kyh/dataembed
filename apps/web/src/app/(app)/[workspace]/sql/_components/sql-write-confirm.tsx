"use client";

import type { SqlExplainResult } from "@repo/contract/sql/sql-schema";
import type { SqlStatement } from "@repo/contract/sql/sql-statements";
import type { StatementKind } from "@repo/contract/sql/statement-kind";
import { statementKind } from "@repo/contract/sql/statement-kind";
import { pluralize } from "@repo/contract/text";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { QueryClient } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";

const writesToConfirm = (statements: readonly SqlStatement[]) =>
  statements.flatMap((statement) => {
    const kind = statementKind(statement.sql);

    return kind.confirm && kind.class === "write" ? [{ kind, statement }] : [];
  });

const estimatedRows = ({ nodes }: SqlExplainResult) => {
  const [root, child] = nodes;

  return root?.nodeType === "ModifyTable" && child?.depth === 1 ? child.planRows : null;
};

const ESTIMATED: ReadonlySet<string> = new Set(["DELETE", "MERGE", "UPDATE"]);

interface ToConfirm {
  estimate: number | null;
  kind: StatementKind;
  statement: SqlStatement;
}

const firstLine = (sql: string) => {
  const [line = ""] = sql.split("\n", 1);

  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
};

const Asked = ({
  items,
  oneTransaction,
}: {
  items: readonly ToConfirm[];
  oneTransaction: boolean;
}) => (
  <span className="flex flex-col gap-2">
    <span className="flex flex-col gap-1">
      {items.map(({ estimate, kind, statement }) => (
        <span key={statement.from} className="flex min-w-0 flex-col">
          <span className="font-medium text-foreground">
            {kind.verb}
            {estimate === null ? null : ` · about ${pluralize(estimate, "row")}`}
          </span>
          <span className="truncate font-mono text-xs">{firstLine(statement.sql)}</span>
        </span>
      ))}
    </span>
    <span>
      {oneTransaction
        ? "It runs in one transaction: all of it, or nothing if a statement fails."
        : "Each statement commits on its own; a failure stops the ones after it."}{" "}
      Nothing undoes it.
    </span>
  </span>
);

const estimateOf = async (
  queryClient: QueryClient,
  input: { dataSource: string; workspace: string },
  { kind, statement }: { kind: StatementKind; statement: SqlStatement },
) => {
  if (!ESTIMATED.has(kind.verb)) {
    return null;
  }

  try {
    const plan = await queryClient.query(
      orpc.sql.explain.queryOptions({ input: { ...input, analyze: false, sql: statement.sql } }),
    );

    return estimatedRows(plan);
  } catch {
    return null;
  }
};

/**
 * Asks before a run that changes or removes what's there, naming each such statement's verb and,
 * for an UPDATE, DELETE or MERGE, the rows Postgres estimates it changes (a plain EXPLAIN, which
 * runs nothing). True when there's nothing to ask, or the person ran it.
 */
export const confirmWrites = async (
  queryClient: QueryClient,
  input: { dataSource: string; workspace: string },
  statements: readonly SqlStatement[],
  oneTransaction: boolean,
) => {
  const asked = writesToConfirm(statements);

  if (asked.length === 0) {
    return true;
  }

  const items = await Promise.all(
    asked.map(async (item) => ({ ...item, estimate: await estimateOf(queryClient, input, item) })),
  );

  const verbs = [...new Set(items.map(({ kind }) => kind.verb))].join(", ");

  const { outcome } = alertDialog.open(`Run ${verbs}?`, {
    action: { label: "Run", variant: "destructive" },
    description: <Asked items={items} oneTransaction={oneTransaction} />,
  });

  return (await outcome) === "confirmed";
};
