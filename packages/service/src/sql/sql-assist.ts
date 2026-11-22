import type { SqlAssistInput, SqlAssistTask } from "@repo/contract/sql/sql-schema";
import type { SourceTables } from "@repo/contract/object/object-schema";

import { db } from "@repo/db/drizzle-client";

import { conflict } from "../crm/errors";
import { requireDataSourceRef } from "../crm/metadata";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { launchSession } from "../agent/launch";
import { isSessionEnded } from "../agent/platform";
import type { AgentRuntime, AgentSessionRow } from "../agent/runtime";
import { requireCaller, requireRuntime } from "../agent/runtime";
import { recordedThreadEvent } from "../agent/thread-events";
import { listSourceTables } from "../object/objects";

/** One inline call's spend at most: a short answer, with no tools to run. */
export const SQL_ASSIST_BUDGET_CENTS = 25;

const MAX_SCHEMA_CHARS = 12_000;

const TITLES: Record<SqlAssistTask["kind"], string> = {
  complete: "Complete SQL",
  edit: "Edit SQL",
  fix: "Fix SQL",
};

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

const fenced = (sql: string) => ["```sql", sql, "```"].join("\n");

const askOf = (task: SqlAssistTask) => {
  switch (task.kind) {
    case "edit": {
      return task.sql.trim() === ""
        ? [`Write SQL that does this: ${task.instruction}`, "Answer with the SQL alone."]
        : [
            "Change this SQL as asked:",
            fenced(task.sql),
            `What to change: ${task.instruction}`,
            "Answer with the whole changed SQL alone, nothing else.",
          ];
    }

    case "fix": {
      return [
        "This statement failed:",
        fenced(task.sql),
        `Postgres said: ${task.error}`,
        "Answer with the statement fixed, alone.",
      ];
    }

    case "complete": {
      return [
        "Continue this SQL where ⟨caret⟩ stands:",
        fenced(`${task.before}⟨caret⟩${task.after}`),
        "Answer with only the text to insert at the caret, never text before or after it: an empty answer when nothing fits.",
      ];
    }

    default: {
      throw task satisfies never;
    }
  }
};

const messageOf = (sourceName: string, tables: SourceTables, task: SqlAssistTask) =>
  [
    `The data source is "${sourceName}", a Postgres database. Its tables, schema-qualified outside ${tables.defaultSchema}:`,
    schemaText(tables),
    ...askOf(task),
  ].join("\n\n");

const FENCE = /^\s*```[a-z]*\n?(?<body>[\s\S]*?)\n?```\s*$/u;

/** The model's answer as SQL: a fence it was told to leave out is taken off. */
export const answerSql = (reply: string, task: SqlAssistTask["kind"]) => {
  const unfenced = FENCE.exec(reply)?.groups?.body ?? reply;

  return task === "complete" ? unfenced.trimEnd() : unfenced.trim();
};

const replyOf = async (runtime: AgentRuntime, row: AgentSessionRow, signal?: AbortSignal) => {
  const { eveSessionId } = row;

  if (eveSessionId === null) {
    throw conflict("The model didn't start. Try again.");
  }

  const caller = requireCaller(row);
  const said: string[] = [];

  try {
    for await (const recorded of runtime.platform.stream(caller, eveSessionId, { signal })) {
      const event = recordedThreadEvent(recorded, {
        ...recorded.meta.position,
        session: row.eveSessionNumber,
      });

      if (event?.kind === "message" && event.role === "agent") {
        said.push(event.text);
      } else if (event?.kind === "error" && !event.retrying) {
        throw conflict(`The model failed: ${event.message}`);
      } else if (event?.kind === "status" && event.status === "idle") {
        break;
      }
    }
  } catch (error) {
    if (!isSessionEnded(error) && !signal?.aborted) {
      throw error;
    }
  } finally {
    if (signal?.aborted) {
      await runtime.platform.cancel(caller, eveSessionId).catch(() => null);
    }
  }

  return said.join("\n");
};

/**
 * One request of the console's inline AI, as a short session of the workspace's agent with no
 * tools: its spend is metered as every session's is, under its own kind, and it ends once it answers.
 */
export const assistSql = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  { dataSource, task }: SqlAssistInput,
  signal?: AbortSignal,
) => {
  const live = requireRuntime(runtime);
  const source = await requireDataSourceRef(db, workspace.organizationId, dataSource);
  const tables = await listSourceTables(workspace, source.id);

  const { row } = await launchSession(live, workspace, {
    message: messageOf(source.name, tables, task),
    principal: { kind: "person", userId: workspace.userId },
    values: { budgetCents: SQL_ASSIST_BUDGET_CENTS, kind: "sql", title: TITLES[task.kind] },
  });

  return { sql: answerSql(await replyOf(live, row, signal), task.kind) };
};
