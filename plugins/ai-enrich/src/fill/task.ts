/**
 * What a fill job is asked to do: the field, the person's prompt, which records, and how to write
 * each value so a person can check it (its sources and reasoning, kept with the change).
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

/** Which records a fill works through. */
export type FillScope =
  | { kind: "all"; total: number }
  | { kind: "empty"; total: number }
  | { kind: "records"; recordIds: readonly string[] };

export interface FillRequest {
  attribute: Pick<Attribute, "label" | "slug" | "type">;
  object: Pick<CrmObject, "labelPlural" | "labelSingular" | "slug">;
  prompt: string;
  scope: FillScope;
}

/** Past this many records, a fill fans out into a workflow run (as agent.md says). */
export const FAN_OUT_AFTER = 20;

export const fillTotal = (scope: FillScope) =>
  scope.kind === "records" ? scope.recordIds.length : scope.total;

const recordsLine = ({ attribute, object, scope }: FillRequest) => {
  const plural = object.labelPlural.toLowerCase();
  switch (scope.kind) {
    case "empty": {
      return `Every one of the ${plural} whose ${attribute.label} is empty (about ${scope.total}): page through records_list on "${object.slug}" filtered on "${attribute.slug}" with the isEmpty operator.`;
    }
    case "all": {
      return `Every one of the ${plural} (about ${scope.total}), replacing what ${attribute.label} holds now: page through records_list on "${object.slug}".`;
    }
    case "records": {
      return `These ${scope.recordIds.length} ${plural}, by id:\n${scope.recordIds.join("\n")}`;
    }
    default: {
      throw scope satisfies never;
    }
  }
};

/** The fill job's task: its first and only message. */
export const fillTask = (request: FillRequest): string => {
  const { attribute, object, prompt } = request;
  const singular = object.labelSingular.toLowerCase();
  const steps = [
    `Fill the field ${attribute.label} ("${attribute.slug}", a ${attribute.type} field) of ${object.labelPlural.toLowerCase()} ("${object.slug}").`,
    `What to write in it, in the words of the person who asked:\n<prompt>\n${prompt}\n</prompt>`,
    `The records: ${recordsLine(request)}`,
    [
      `For each ${singular}:`,
      `- Read what you need of it, and research the answer the prompt asks for, on the web when it needs to.`,
      `- Write only ${attribute.label}, with records_update_many (many at once) or records_update, in a value its type takes (workspace_describe lists its type, and a select field's options). Give provenance for it: the pages you used as sources, and a sentence or two of reasoning.`,
      `- When you can't find an answer you trust, leave it as it is: never guess.`,
    ].join("\n"),
    `Change nothing else: no other field and no other record.`,
  ];
  if (fillTotal(request.scope) > FAN_OUT_AFTER) {
    steps.push(
      `There are more than ${FAN_OUT_AFTER}: start a workflow run that works through them in batches, and wait for it to end.`,
    );
  }
  steps.push(
    `When you are done, end your turn with a short summary: how many you filled, and how many you left and why.`,
  );
  return steps.join("\n\n");
};
