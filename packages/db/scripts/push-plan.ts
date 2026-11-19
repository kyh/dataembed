// What an agent may push to production unattended: a schema push that only adds. drizzle-kit's dry
// run (`push --explain --output json`) is read here; a rename, a drop or a changed column is the
// owner's (`pnpm db:push-remote`), since nothing undoes it and the push runs in no transaction.
import { z } from "zod";

const unresolvedSchema = z.looseObject({
  entity: z.array(z.string()),
  kind: z.string(),
  type: z.string(),
});

const columnSchema = z.looseObject({
  default: z.unknown(),
  generated: z.unknown(),
  identity: z.unknown(),
  name: z.string(),
  notNull: z.boolean(),
  table: z.string(),
});

const statementSchema = z.looseObject({ column: columnSchema.optional(), type: z.string() });

const reportSchema = z.discriminatedUnion("status", [
  z.looseObject({ status: z.literal("no_changes") }),
  z.looseObject({ status: z.literal("missing_hints"), unresolved: z.array(unresolvedSchema) }),
  z.looseObject({ statements: z.array(statementSchema), status: z.literal("ok") }),
]);

type DryRun = z.infer<typeof reportSchema>;
type Statement = z.infer<typeof statementSchema>;

/** drizzle-kit's answer to a create-or-rename question: always create, never guess a rename. */
export interface CreateHint {
  entity: string[];
  kind: string;
  type: "create";
}

export type PushPlan =
  | { kind: "unchanged" }
  | { hints: CreateHint[]; kind: "answer" }
  | { kind: "apply"; statements: string[] }
  | { kind: "refuse"; reasons: string[] };

// An enum change drizzle-kit can make by adding values is `alter_enum`; one that drops a value is
// `recreate_enum`, refused with every other kind not listed.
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

/** Postgres refuses it on a table that has rows, after the statements before it ran. */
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

/** The dry run's report, its last JSON line; null when there is none or drizzle-kit's shape moved. */
export const reportOf = (output: string): DryRun | null => {
  const line = output
    .split("\n")
    .map((text) => text.trim())
    .findLast((text) => text.startsWith("{"));
  if (line === undefined) {
    return null;
  }
  try {
    const parsed = reportSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const planOf = (report: DryRun | null): PushPlan => {
  if (report === null) {
    return { kind: "refuse", reasons: ["drizzle-kit's dry run answered nothing readable"] };
  }
  switch (report.status) {
    case "no_changes": {
      return { kind: "unchanged" };
    }
    case "missing_hints": {
      const losses = report.unresolved.filter(({ type }) => type !== "rename_or_create");
      if (losses.length > 0) {
        return {
          kind: "refuse",
          reasons: losses.map(({ entity, kind, type }) => `${type} ${kind} ${entity.join(".")}`),
        };
      }
      return {
        hints: report.unresolved.map(({ entity, kind }) => ({ entity, kind, type: "create" })),
        kind: "answer",
      };
    }
    case "ok": {
      const reasons = report.statements.flatMap((statement) => refusalOf(statement) ?? []);
      return reasons.length > 0
        ? { kind: "refuse", reasons }
        : { kind: "apply", statements: report.statements.map(described) };
    }
    default: {
      throw report satisfies never;
    }
  }
};
