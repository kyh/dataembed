import type { Hint, MissingHint, push } from "drizzle-kit/cli";
import { z } from "zod";

type PushResult = Awaited<ReturnType<typeof push>>;

const columnSchema = z.looseObject({
  default: z.unknown(),
  generated: z.unknown(),
  identity: z.unknown(),
  name: z.string(),
  notNull: z.boolean(),
  table: z.string(),
});

const statementSchema = z.looseObject({ column: columnSchema.optional(), type: z.string() });

const explainedSchema = z.looseObject({ statements: z.array(statementSchema) });

type Statement = z.infer<typeof statementSchema>;

export type PushMode = "guarded" | "unguarded";

type PushPlan =
  | { kind: "unchanged" }
  | { created: string[]; hints: Hint[]; kind: "answer"; losses: string[] }
  | { kind: "apply"; statements: string[] }
  | { kind: "refuse"; reasons: string[] }
  | { kind: "fail"; reason: string };

const ADDITIVE = new Set([
  "add_check",
  "add_column",
  "add_pk",
  "alter_enum",
  "create_enum",
  "create_fk",
  "create_index",
  "create_policy",
  "create_schema",
  "create_sequence",
  "create_table",
  "create_view",
]);

const nameOf = (statement: Statement) => {
  for (const value of Object.values(statement)) {
    const named = z
      .looseObject({ name: z.string(), table: z.string().optional() })
      .safeParse(value);

    if (named.success) {
      const { name, table } = named.data;

      return table === undefined ? name : `${table}.${name}`;
    }
  }

  return "(unnamed)";
};

const described = (statement: Statement) => `${statement.type} ${nameOf(statement)}`;

const fillsNoRows = ({ column, type }: Statement) =>
  type === "add_column" &&
  column !== undefined &&
  column.notNull &&
  column.default === null &&
  column.identity === null &&
  column.generated === null;

const refusalOf = (statement: Statement) => {
  if (!ADDITIVE.has(statement.type)) {
    return `${described(statement)}: not an addition`;
  }

  return fillsNoRows(statement) ? `${described(statement)}: NOT NULL with no default` : null;
};

const entityOf = ({ entity, kind }: MissingHint) => `${kind} ${entity.join(".")}`;

const lossOf = (question: Extract<MissingHint, { type: "confirm_data_loss" }>) => {
  switch (question.reason) {
    case "non_empty": {
      return `${entityOf(question)} (it has rows)`;
    }

    case "table_recreate": {
      return `${entityOf(question)} (recreated)`;
    }

    case "type_change": {
      const { from, to } = question.reason_details;

      return `${entityOf(question)} (${from} to ${to})`;
    }

    default: {
      const exhaustive: never = question;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const answerOf = (question: MissingHint, mode: PushMode) => {
  switch (question.type) {
    case "rename_or_create": {
      return { ...question, type: "create" } satisfies Hint;
    }

    case "confirm_data_loss": {
      if (mode === "guarded") {
        return null;
      }

      if (question.reason === "type_change") {
        const { reason: _reason, reason_details: _details, ...asked } = question;

        return { ...asked, type: "confirm_data_loss" } satisfies Hint;
      }

      const { reason: _reason, ...asked } = question;

      return { ...asked, type: "confirm_data_loss" } satisfies Hint;
    }

    default: {
      const exhaustive: never = question;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const planOf = (result: PushResult, mode: PushMode) => {
  switch (result.status) {
    case "error": {
      return {
        kind: "fail",
        reason: result.error.message ?? result.error.code,
      } satisfies PushPlan;
    }

    case "no_changes": {
      return { kind: "unchanged" } satisfies PushPlan;
    }

    case "missing_hints": {
      const unanswered = result.unresolved.filter((question) => answerOf(question, mode) === null);

      if (unanswered.length > 0) {
        return {
          kind: "refuse",
          reasons: unanswered.map((q) => `${q.type} ${entityOf(q)}`),
        } satisfies PushPlan;
      }

      return {
        created: result.unresolved.filter((q) => q.type === "rename_or_create").map(entityOf),
        hints: result.unresolved.flatMap((question) => answerOf(question, mode) ?? []),
        kind: "answer",
        losses: result.unresolved.flatMap((q) => (q.type === "confirm_data_loss" ? lossOf(q) : [])),
      } satisfies PushPlan;
    }

    case "ok": {
      const explained = explainedSchema.safeParse(result);

      if (!explained.success) {
        return {
          kind: "fail",
          reason: "drizzle-kit's dry run listed no statements",
        } satisfies PushPlan;
      }

      const { statements } = explained.data;

      if (mode === "unguarded") {
        return {
          kind: "apply",
          statements: statements.map((s) => refusalOf(s) ?? described(s)),
        } satisfies PushPlan;
      }

      const reasons = statements.flatMap((statement) => refusalOf(statement) ?? []);

      return (
        reasons.length > 0
          ? { kind: "refuse", reasons }
          : { kind: "apply", statements: statements.map(described) }
      ) satisfies PushPlan;
    }

    default: {
      const exhaustive: never = result;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
