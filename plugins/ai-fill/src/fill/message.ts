import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { RecordTotal } from "@repo/contract/record/record-schema";
import { countLabel } from "@repo/contract/record/record-schema";

export type FillSelection =
  | { kind: "all"; total: RecordTotal }
  | { kind: "empty"; total: RecordTotal }
  | { kind: "records"; recordIds: readonly string[] };

export interface FillRequest {
  field: Pick<Field, "label" | "slug" | "type">;
  object: Pick<DataObject, "labelPlural" | "labelSingular" | "slug">;
  prompt: string;
  selection: FillSelection;
}

export const fillTotal = (selection: FillSelection) =>
  (selection.kind === "records"
    ? { count: selection.recordIds.length, kind: "exact" }
    : selection.total) satisfies RecordTotal;

const recordsLine = ({ field, object, selection }: FillRequest) => {
  const plural = object.labelPlural.toLowerCase();

  switch (selection.kind) {
    case "empty": {
      return `Every one of the ${plural} whose ${field.label} is empty (${countLabel(selection.total)}): page through records_list on "${object.slug}" filtered on "${field.slug}" with the isEmpty operator.`;
    }

    case "all": {
      return `Every one of the ${plural} (${countLabel(selection.total)}), replacing what ${field.label} holds now: page through records_list on "${object.slug}".`;
    }

    case "records": {
      return `These ${selection.recordIds.length} ${plural}, by id:\n${selection.recordIds.join("\n")}`;
    }

    default: {
      const exhaustive: never = selection;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

export const fillMessage = (request: FillRequest) => {
  const { field, object, prompt } = request;
  const singular = object.labelSingular.toLowerCase();

  return [
    `Fill the field ${field.label} ("${field.slug}", a ${field.type} field) of ${object.labelPlural.toLowerCase()} ("${object.slug}").`,
    `What to write in it, in the words of the person who asked:\n<prompt>\n${prompt}\n</prompt>`,
    `The records: ${recordsLine(request)}`,
    [
      `For each ${singular}:`,
      `- Read what you need of it, and research the answer the prompt asks for, on the web when it needs to.`,
      `- Write only ${field.label}, with records_update (many records a call), in a value its type takes (workspaces_describe lists its type, and a select field's options). Give provenance for it: the pages you used as sources, and a sentence or two of reasoning.`,
      `- When you can't find an answer you trust, leave it as it is: never guess.`,
    ].join("\n"),
    `Change nothing else: no other field and no other record.`,
    `When you are done, end your turn with a short summary: how many you filled, and how many you left and why.`,
  ].join("\n\n");
};
