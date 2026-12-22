import { findRef } from "@repo/contract/field/field-ref";
import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { listSome } from "@repo/contract/text";
import type { ActionOutcome, PluginContext } from "@repo/plugin-sdk/server";
import { ActionRefusalError, definePluginServer } from "@repo/plugin-sdk/server";

import { fillColumnInput, fillRecordsInput } from "./fill/input.ts";
import type { FillSelection } from "./fill/message.ts";
import { fillMessage, fillTotal } from "./fill/message.ts";
import { manifest } from "./manifest.ts";

const promptFor = (field: Field, given: string | undefined) => {
  const prompt = given ?? field.config.ai?.prompt;

  if (prompt === undefined) {
    throw new ActionRefusalError(`Write a prompt: ${field.label} has none saved.`);
  }

  return prompt;
};

const LISTED_FIELDS = 40;

const noSuchField = (object: DataObject, fields: readonly Field[], ref: string) => {
  const fillable = fields.flatMap((field) =>
    !field.hidden && field.writable.update ? [field.slug] : [],
  );

  const which =
    fillable.length > 0
      ? `Fillable fields: ${listSome(fillable, LISTED_FIELDS)}.`
      : "None of their fields can be filled.";

  return `${object.labelPlural} have no field "${ref.trim()}". ${which}`;
};

const startFill = async (
  ctx: PluginContext,
  {
    field,
    object,
    prompt,
    selection,
  }: {
    field: Field;
    object: DataObject;
    prompt: string;
    selection: FillSelection;
  },
) => {
  const total = fillTotal(selection);

  const job = await ctx.agent.startJob({
    kind: "fill",
    objectId: object.id,
    message: fillMessage({ field, object, prompt, selection }),
    title: `Fill ${field.label}`,
    total: total.count,
  });

  return {
    job,
    kind: "job",
    message: `Filling ${field.label} for ${countLabel(total)} ${(total.count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}.`,
  } satisfies ActionOutcome;
};

export default definePluginServer(manifest, {
  actions: {
    "fill-column": {
      description:
        "Fills this field for each record with AI: the empty ones (or all), from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
      execute: async ({ ctx, input, target: { field, object } }) => {
        const prompt = promptFor(field, input.prompt);

        const page = await ctx.records.list({
          filter: input.onlyEmpty
            ? {
                conditions: [{ field: field.id, operator: "isEmpty", value: "" }],
                join: "and",
              }
            : undefined,
          limit: 1,
          object: object.id,
        });

        if (page.total === null) {
          throw new Error(
            `Couldn't count the ${object.labelPlural.toLowerCase()} to fill. Try again.`,
          );
        }

        const { total } = page;

        if (total.count === 0) {
          return {
            kind: "result",
            message: input.onlyEmpty
              ? `Every one of the ${object.labelPlural.toLowerCase()} has ${field.label} already.`
              : `There are no ${object.labelPlural.toLowerCase()} to fill.`,
          };
        }

        return await startFill(ctx, {
          field,
          object,
          prompt,
          selection: { kind: input.onlyEmpty ? "empty" : "all", total },
        });
      },
      icon: "sparkles",
      input: fillColumnInput,
      requires: ["update"],
      target: "field",
      title: "Fill with AI",
    },
    "fill-records": {
      description:
        "Fills one field of the selected records with AI, from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
      execute: async ({ ctx, input, target: { fields, object, recordIds } }) => {
        const field = findRef(fields, input.field);

        if (!field) {
          throw new ActionRefusalError(noSuchField(object, fields, input.field));
        }

        if (!field.writable.update) {
          throw new ActionRefusalError(`${field.label} can't be changed, so it can't be filled.`);
        }

        return await startFill(ctx, {
          field,
          object,
          prompt: promptFor(field, input.prompt),
          selection: { kind: "records", recordIds },
        });
      },
      icon: "sparkles",
      input: fillRecordsInput,
      requires: ["update"],
      target: "records",
      title: "Fill with AI",
    },
  },
});
