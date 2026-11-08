/**
 * AI fill: actions that start a fill job (`ctx.agent.startJob`), our agent writing a field for
 * each record from a prompt, with the sources and reasoning behind each value kept in the
 * record's activity. The prompt is the one given, else the one saved on the field
 * (`attribute.config.ai`); the fill form saves what it sends.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionOutcome, PluginContext, ResolvedTarget } from "@repo/plugin-sdk/server";
import { definePluginServer } from "@repo/plugin-sdk/server";

import { fillColumnInput, fillRecordsInput } from "./fill/input";
import type { FillScope } from "./fill/task";
import { fillTask, fillTotal } from "./fill/task";
import { manifest } from "./manifest";

/** The target's object, which an attribute or records action always has. */
const objectOf = (target: ResolvedTarget): CrmObject => {
  if (!target.object) {
    throw new Error("Choose an object to fill.");
  }
  return target.object;
};

/** The prompt given, else the field's saved one; an error when there is neither. */
const promptFor = (attribute: Attribute, given: string | undefined) => {
  const prompt = given ?? attribute.config.ai?.prompt;
  if (prompt === undefined) {
    throw new Error(`Write a prompt: ${attribute.label} has none saved.`);
  }
  return prompt;
};

const assertWritable = (attribute: Attribute) => {
  if (!attribute.writable.update) {
    throw new Error(`${attribute.label} can't be changed, so it can't be filled.`);
  }
};

/** Starts the fill job of `attribute` over `scope`, answered as the action's outcome. */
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
): Promise<ActionOutcome> => {
  const total = fillTotal(scope);
  const job = await ctx.agent.startJob({
    kind: "fill",
    objectId: object.id,
    task: fillTask({ attribute, object, prompt, scope }),
    title: `Fill ${attribute.label}`,
    total,
  });
  return {
    job,
    kind: "job",
    message: `Filling ${attribute.label} for ${total} ${(total === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}.`,
  };
};

export default definePluginServer(manifest, (api) => {
  api.actions.register({
    description:
      "Fills this field for each record with AI: the empty ones (or all), from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
    execute: async ({ ctx, input, target }) => {
      const object = objectOf(target);
      const { attribute } = target;
      if (!attribute) {
        throw new Error("Choose the field to fill.");
      }
      assertWritable(attribute);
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
      const total = page.total.count;
      if (total === 0) {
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
    id: "fill-column",
    input: fillColumnInput,
    requires: ["update"],
    target: "attribute",
    title: "Fill with AI",
  });

  api.actions.register({
    description:
      "Fills one field of the selected records with AI, from a prompt (or the one saved on the field), citing the sources behind each value. It runs as a job.",
    execute: ({ ctx, input, target }) => {
      const object = objectOf(target);
      const ref = input.attribute.toLowerCase();
      const attribute = target.attributes.find(
        (candidate) =>
          candidate.id === input.attribute ||
          candidate.slug === input.attribute ||
          candidate.label.toLowerCase() === ref,
      );
      if (!attribute) {
        throw new Error(`${object.labelPlural} have no field "${input.attribute}".`);
      }
      assertWritable(attribute);
      if (target.recordIds.length === 0) {
        throw new Error(`Select the ${object.labelPlural.toLowerCase()} to fill.`);
      }
      return startFill(ctx, {
        attribute,
        object,
        prompt: promptFor(attribute, input.prompt),
        scope: { kind: "records", recordIds: target.recordIds },
      });
    },
    icon: "sparkles",
    id: "fill-records",
    input: fillRecordsInput,
    requires: ["update"],
    target: "records",
    title: "Fill with AI",
  });
});
