// What an approval says beyond its summary where a count says too little: the records a held call
// hits, named when it's asked (they may be gone once it runs), and what a run came to, which
// everyone may read. Keyed by procedure; a procedure without one says only its summary.
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { deleteRecordsInput } from "@repo/contract/record/record-schema";
import { listSome, pluralize, truncate } from "@repo/contract/text";
import { z } from "zod";

import { recordsNamed } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";

const SHOWN = 3;
const LABEL_MAX = 60;

interface Describer {
  outcome: (result: JsonValue) => string | null;
  targets: (workspace: WorkspaceContext, input: JsonObject) => Promise<string | null>;
}

const recordTargets = ({ labels, missing }: { labels: string[]; missing: string[] }) =>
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
      outcome: (result) => {
        const deleted = deletedSchema.safeParse(result).data?.deleted;
        if (deleted === undefined) {
          return null;
        }
        return deleted === 0
          ? "Deleted nothing: none of the records was there anymore."
          : `Deleted ${pluralize(deleted, "record")}.`;
      },
      targets: async (workspace, input) => {
        const parsed = deleteRecordsInput.safeParse(input);
        return parsed.success ? recordTargets(await recordsNamed(workspace, parsed.data)) : null;
      },
    },
  ],
]);

/** Best effort: a source that can't be read now leaves the approval with its summary alone. */
export const targetsOf = async (
  workspace: WorkspaceContext,
  procedure: string,
  input: JsonObject,
) => {
  const describer = DESCRIBERS.get(procedure);
  if (!describer) {
    return null;
  }
  try {
    return await describer.targets(workspace, input);
  } catch {
    return null;
  }
};

export const outcomeOf = (procedure: string, result: JsonValue) =>
  DESCRIBERS.get(procedure)?.outcome(result) ?? null;
