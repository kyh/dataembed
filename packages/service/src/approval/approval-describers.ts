import { deleteRecordsInput } from "@repo/contract/record/record-schema";
import { listSome, pluralize, truncate } from "@repo/contract/text";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { z } from "zod";

import { recordsNamed } from "../record/record-reads.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

const SHOWN = 3;
const LABEL_MAX = 60;

interface Describer {
  outcome: (result: JsonValue) => string | null;
  affectedRecords: (workspace: WorkspaceContext, input: JsonObject) => Promise<string | null>;
}

const recordsLabelled = ({ labels, missing }: { labels: string[]; missing: string[] }) =>
  [
    labels.length > 0
      ? listSome(
          labels.map((label) => truncate(label, LABEL_MAX)),
          SHOWN,
        )
      : null,
    missing.length > 0 ? `not found: ${listSome(missing, SHOWN)}` : null,
  ]
    .filter((part) => part !== null)
    .join("; ");

const deletedSchema = z.object({ deleted: z.number().int().nonnegative() });

const DESCRIBERS = new Map<string, Describer>([
  [
    "records.delete",
    {
      affectedRecords: async (workspace, input) => {
        const parsed = deleteRecordsInput.safeParse(input);

        return parsed.success ? recordsLabelled(await recordsNamed(workspace, parsed.data)) : null;
      },
      outcome: (result) => {
        const deleted = deletedSchema.safeParse(result).data?.deleted;

        if (deleted === undefined) {
          return null;
        }

        return deleted === 0
          ? "Deleted nothing: none of the records was there anymore."
          : `Deleted ${pluralize(deleted, "record")}.`;
      },
    },
  ],
]);

/** Best effort: a source that can't be read now leaves the approval with its summary alone. */
export const affectedRecordsOf = async (
  workspace: WorkspaceContext,
  procedure: string,
  input: JsonObject,
) => {
  const describer = DESCRIBERS.get(procedure);

  if (!describer) {
    return null;
  }

  try {
    return await describer.affectedRecords(workspace, input);
  } catch {
    return null;
  }
};

export const outcomeOf = (procedure: string, result: JsonValue) =>
  DESCRIBERS.get(procedure)?.outcome(result) ?? null;
