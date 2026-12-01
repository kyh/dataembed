import type { OneShotAiFeature } from "@repo/contract/ai/ai-schema";
import type { SourceTables } from "@repo/contract/data-source/data-source-schema";
import type { SqlAssistInput, SqlAssistTask } from "@repo/contract/sql/sql-schema";
import { db } from "@repo/db/drizzle-client";

import type { OneShotRuntime } from "../ai/one-shot.ts";
import {
  callModelOnce,
  quickModel,
  requireOneShotRuntime,
  workspaceStrongModel,
} from "../ai/one-shot.ts";
import { section } from "../ai/prompt-sections.ts";
import { listSourceTables } from "../data-source/data-sources.ts";
import { requireDataSourceRef } from "../object/metadata.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

const MAX_SCHEMA_CHARS = 12_000;

const COMPLETION_TOKENS = 200;
const REWRITE_TOKENS = 8000;

const schemaText = ({ defaultSchema, tables }: SourceTables) => {
  const lines: string[] = [];
  let size = 0;

  for (const { columns, name, schema } of tables) {
    const line = `${schema === defaultSchema ? "" : `${schema}.`}${name} (${columns.join(", ")})`;
    size += line.length + 1;

    if (size > MAX_SCHEMA_CHARS) {
      lines.push("…and more tables");

      break;
    }

    lines.push(line);
  }

  return lines.length === 0 ? "(no tables)" : lines.join("\n");
};

const STYLE =
  "Write as the person does: the same letter case for keywords and names, the same spacing around operators and commas, the same quoting, indentation and line breaks.";

const NAMES_FROM_SCHEMA =
  "Use only the tables and columns the schema lists: never a name it doesn't.";

const LITERAL_VALUES =
  "The SQL runs as written, with nothing bound: never placeholders or parameters ($1, ?, :name). Where a value is needed and the request gives none, use the shortest literal of the right type, never made-up data.";

const BARE_SQL =
  "Answer with the SQL alone: no prose, no Markdown and no fences. It goes into the editor as you write it.";

const RULES: Record<SqlAssistTask["kind"], readonly string[]> = {
  complete: [
    "You complete SQL inline, as the person types in dataembed's SQL console.",
    "Your answer is inserted at the caret exactly as you write it, so it is that text alone: no prose, no Markdown, no fences. When nothing sensible continues the text, answer with nothing at all, not a word about why.",
    "Write the structure, never data: keywords, operators, functions, and the tables, columns and enum values the schema lists. Any other value (a name, an amount, a date) is the person's to type: stop just before it, before its opening quote too.",
    "Continue only the statement the caret is in, a few lines at most, and stop where it ends: never begin another.",
    "Never repeat text that is already before or after the caret.",
    STYLE,
    "The editor adds no space for you: when the text before the caret ends a word and yours begins the next one, begin with the space the person would type.",
    NAMES_FROM_SCHEMA,
  ],
  edit: [
    "You edit SQL in dataembed's SQL console, as the person asks.",
    BARE_SQL,
    "Change what the request asks for and keep the rest as it was, its formatting too. When the SQL holds several statements, change each one the request is about.",
    NAMES_FROM_SCHEMA,
    LITERAL_VALUES,
    STYLE,
  ],
  fix: [
    "You fix a statement Postgres refused in dataembed's SQL console.",
    BARE_SQL,
    "Fix what the error names and whatever else keeps the statement from running; change nothing more, its formatting included. A statement with nothing left to fix comes back as it was.",
    NAMES_FROM_SCHEMA,
    LITERAL_VALUES,
  ],
};

const instructionsOf = (sourceName: string, tables: SourceTables, task: SqlAssistTask) =>
  [
    ...RULES[task.kind],
    `The data source is "${sourceName}", a Postgres database. Its tables and their columns, schema-qualified outside ${tables.defaultSchema}:`,
    section("schema", schemaText(tables)),
  ].join("\n\n");

const CARET_SECTIONS = { after: "after_caret", before: "before_caret" } as const;

const promptOf = (task: SqlAssistTask) => {
  switch (task.kind) {
    case "complete": {
      return [
        section(CARET_SECTIONS.before, task.before),
        section(CARET_SECTIONS.after, task.after),
      ].join("\n");
    }

    case "edit": {
      return task.sql.trim() === ""
        ? section("request", `The tab is empty: write SQL that does this. ${task.instruction}`)
        : [section("sql", task.sql), section("request", task.instruction)].join("\n");
    }

    case "fix": {
      return [section("statement", task.sql), section("error", task.error)].join("\n");
    }

    default: {
      const exhaustive: never = task;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const FEATURES = {
  complete: "sql_complete",
  edit: "sql_edit",
  fix: "sql_fix",
} as const satisfies Record<SqlAssistTask["kind"], OneShotAiFeature>;

const FENCE = /^\s*```[a-z]*\n?(?<body>[\s\S]*?)\n?```\s*$/u;

/** The model's answer as SQL: a fence it was told to leave out is taken off. */
export const answerSql = (reply: string, task: SqlAssistTask["kind"]) => {
  const unfenced = FENCE.exec(reply)?.groups?.body ?? reply;

  return task === "complete" ? unfenced.trimEnd() : unfenced.trim();
};

const callOf = async (workspace: WorkspaceContext, task: SqlAssistTask) =>
  task.kind === "complete"
    ? {
        maxOutputTokens: COMPLETION_TOKENS,
        model: quickModel(),
        stopSequences: ["\n\n"],
        temperature: 0,
      }
    : {
        maxOutputTokens: REWRITE_TOKENS,
        model: await workspaceStrongModel(workspace.workspaceId),
      };

/**
 * One request of the console's inline AI, as one model call with no tools: a completion on a quick
 * model, an edit or a fix on the workspace's. Its cost is metered under its feature.
 */
export const assistSql = async (
  runtime: OneShotRuntime | null,
  workspace: WorkspaceContext,
  { dataSource, task }: SqlAssistInput,
  signal?: AbortSignal,
) => {
  const live = await requireOneShotRuntime(runtime, workspace);
  const source = await requireDataSourceRef(db, workspace.workspaceId, dataSource);
  const tables = await listSourceTables(workspace, source.id);

  const reply = await callModelOnce(live, workspace, {
    ...(await callOf(workspace, task)),
    feature: FEATURES[task.kind],
    instructions: instructionsOf(source.name, tables, task),
    prompt: promptOf(task),
    signal,
  });

  return { sql: answerSql(reply, task.kind) };
};
