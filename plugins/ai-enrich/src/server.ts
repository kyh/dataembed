import { findRef } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { countLabel, listSome } from "@repo/contract/text";
import type { ActionOutcome, PluginContext } from "@repo/plugin-sdk/server";
import { ActionRefusalError, definePluginServer } from "@repo/plugin-sdk/server";

import { fillColumnInput, fillRecordsInput } from "./fill/input";
import type { FillScope } from "./fill/task";
import { fillTask, fillTotal } from "./fill/task";
import { manifest } from "./manifest";

const promptFor = (attribute: Attribute, given: string | undefined) => {
  const prompt = given ?? attribute.config.ai?.prompt;

  if (prompt === undefined) {
    throw new ActionRefusalError(`Write a prompt: ${attribute.label} has none saved.`);
  }

  return prompt;
};

const LISTED_FIELDS = 40;

const noSuchField = (object: CrmObject, attributes: readonly Attribute[], ref: string) => {
  const fillable = attributes.flatMap((attribute) =>
    !attribute.isHidden && attribute.writable.update ? [attribute.slug] : [],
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
    attribute,
    object,
    prompt,
    scope,
  }: {
    attribute: Attribute;
    object: CrmObject;
    prompt: string;
    scope: FillScope;
  },
) => {
  const total = fillTotal(scope);

  const job = await ctx.agent.startJob({
    kind: "fill",
    objectId: object.id,
    task: fillTask({ attribute, object, prompt, scope }),
    title: `Fill ${attribute.label}`,
    total: total.count,
  });

  return {
    job,
    kind: "job",
    message: `Filling ${attribute.label} for ${countLabel(total)} ${(total.count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}.`,
  } satisfies ActionOutcome;
};

export default definePluginServer(manifest, {
  actions: {
    "fill-column": {
      description:
        "Fills this field for each record with AI: the empty ones (or all), from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
      execute: async ({ ctx, input, target: { attribute, object } }) => {
        const prompt = promptFor(attribute, input.prompt);

        const page = await ctx.records.list({
          filter: input.onlyEmpty
            ? {
                conditions: [{ attributeId: attribute.id, operator: "isEmpty", value: "" }],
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
              ? `Every one of the ${object.labelPlural.toLowerCase()} has ${attribute.label} already.`
              : `There are no ${object.labelPlural.toLowerCase()} to fill.`,
          };
        }

        return startFill(ctx, {
          attribute,
          object,
          prompt,
          scope: { kind: input.onlyEmpty ? "empty" : "all", total },
        });
      },
      icon: "sparkles",
      input: fillColumnInput,
      requires: ["update"],
      target: "attribute",
      title: "Fill with AI",
    },
    "fill-records": {
      description:
        "Fills one field of the selected records with AI, from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
      execute: ({ ctx, input, target: { attributes, object, recordIds } }) => {
        const attribute = findRef(attributes, input.attribute);

        if (!attribute) {
          throw new ActionRefusalError(noSuchField(object, attributes, input.attribute));
        }

        if (!attribute.writable.update) {
          throw new ActionRefusalError(
            `${attribute.label} can't be changed, so it can't be filled.`,
          );
        }

        return startFill(ctx, {
          attribute,
          object,
          prompt: promptFor(attribute, input.prompt),
          scope: { kind: "records", recordIds },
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
