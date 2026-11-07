import { agentToolNamed, callTitle, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isJsonObject, isText, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { humanize } from "@repo/contract/text";
import { z } from "zod";

/**
 * How a copilot tool call reads in the conversation, built from the contract's agent catalog
 * (`agentCatalog`) and the call's (possibly still streaming) input: the tool's summary and what
 * the call acts on ("Remove a member: ada@acme.com"), in each state of the call, the caution style
 * of a destructive tool, and the input with every secret (`writeOnly`) masked, which its approval
 * card lays out field by field (`approvalGroups`). A tool the catalog doesn't know reads as its
 * humanized name.
 */
interface ToolDisplay {
  /** The approval card's title. */
  approval: string;
  /** The person said no. */
  denied: string;
  /** May overwrite or delete what is stored: the approval card asks with caution. */
  destructive: boolean;
  /** Finished. */
  done: string;
  /** Failed. */
  failed: string;
  icon: ToolIcon;
  /** The input as it may be shown: secrets masked. */
  input: JsonValue | undefined;
  /** In progress. */
  running: string;
}

export type ToolIcon = "read" | "add" | "change" | "outside" | "tool";

export const describeToolCall = (toolName: string, input?: JsonValue): ToolDisplay => {
  const tool = agentToolNamed(toolName);
  if (!tool) {
    const name = humanize(toolName) || "Tool";
    return {
      approval: `Allow ${name}?`,
      denied: `Didn't run ${name}`,
      destructive: false,
      done: `Ran ${name}`,
      failed: `Couldn't run ${name}`,
      icon: "tool",
      input,
      running: `Running ${name}`,
    };
  }
  const shown = maskWriteOnly(tool, input);
  const title = callTitle(tool, shown);
  const { destructive, kind, openWorld } = tool.access;
  let icon: ToolIcon = "add";
  if (kind === "read") {
    icon = "read";
  } else if (openWorld) {
    icon = "outside";
  } else if (destructive) {
    icon = "change";
  }
  return {
    approval: title,
    denied: `Not done: ${title}`,
    destructive: kind === "write" && destructive === true,
    done: title,
    failed: `Failed: ${title}`,
    icon,
    input: shown,
    running: `${title}…`,
  };
};

/** The values a record write proposes, for its approval card; `heading` names the record. */
interface ProposedRecord {
  /** "Record 2 of 3", or the id of the record an update changes; null for a single record. */
  heading: string | null;
  values: JsonObject;
}

const valuesOf = z.object({ values: jsonObjectSchema });
const proposedInput = z.union([
  z.object({ records: z.array(valuesOf).min(1) }),
  z.object({ updates: z.array(valuesOf.extend({ recordId: z.string() })).min(1) }),
  valuesOf.extend({ recordId: z.string().optional() }),
]);

/**
 * The records a call's input would write, value by value (`records_create`'s records,
 * `records_update_many`'s updates, `records_update`'s values), or null when it writes no record
 * values. Pass the input as shown (`ToolDisplay.input`: secrets masked).
 */
export const proposedRecords = (input?: JsonValue): ProposedRecord[] | null => {
  const parsed = proposedInput.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  const { data } = parsed;
  if ("records" in data) {
    const { length } = data.records;
    return data.records.map((record, index) => ({
      heading: length === 1 ? null : `Record ${index + 1} of ${length}`,
      values: record.values,
    }));
  }
  if ("updates" in data) {
    return data.updates.map((update) => ({ heading: update.recordId, values: update.values }));
  }
  return [{ heading: null, values: data.values }];
};

/** A value of a call's input as its approval card lays it out. */
export type ApprovalValue =
  | { fields: readonly ApprovalField[]; kind: "fields" }
  | { items: readonly ApprovalValue[]; kind: "list" }
  | { kind: "none"; text: string }
  | { kind: "text"; text: string };

/** A row of an approval card: one field of the input, by a label a person reads. */
export interface ApprovalField {
  /** The field as the input names it: labels can repeat (`first_name`, `firstName`), keys can't. */
  key: string;
  label: string;
  value: ApprovalValue;
}

/** Rows an approval card shows together; `heading` names their record (`ProposedRecord`). */
interface ApprovalGroup {
  fields: readonly ApprovalField[];
  heading: string | null;
}

/** Words `humanize` would spell as a name: "apiKey" reads "API key", "recordIds" "Record IDs". */
const INITIALISMS = /\b(?:api|ca|id|ssl|url)(?=s?\b)/giu;

const fieldLabel = (key: string) =>
  humanize(key).replaceAll(INITIALISMS, (word) => word.toUpperCase());

const approvalValue = (value: JsonValue): ApprovalValue => {
  if (value === null) {
    return { kind: "none", text: "(clear)" };
  }
  if (isText(value)) {
    return value.trim() === "" ? { kind: "none", text: "(blank)" } : { kind: "text", text: value };
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? { kind: "none", text: "(none)" }
      : { items: value.map(approvalValue), kind: "list" };
  }
  if (isJsonObject(value)) {
    const fields = Object.entries(value).map(([key, inner]) => ({
      key,
      label: fieldLabel(key),
      value: approvalValue(inner),
    }));
    return fields.length === 0 ? { kind: "none", text: "(none)" } : { fields, kind: "fields" };
  }
  if (value === true || value === false) {
    return { kind: "text", text: value ? "Yes" : "No" };
  }
  return { kind: "text", text: String(value) };
};

/** An input's fields; `{}` has none, and input that isn't an object is one field of its own. */
const fieldsOf = (input: JsonValue | undefined): readonly ApprovalField[] => {
  if (input === undefined) {
    return [];
  }
  const value = approvalValue(input);
  if (value.kind === "fields") {
    return value.fields;
  }
  return isJsonObject(input) ? [] : [{ key: "input", label: "Input", value }];
};

/**
 * What a call's approval card lists: each record a write would save, or else the whole input, a
 * row per field and every value whole, as the person approves exactly these. Empty when there is
 * nothing to show. Pass the input as shown (`ToolDisplay.input`: secrets masked).
 */
export const approvalGroups = (input?: JsonValue): ApprovalGroup[] => {
  const groups = (proposedRecords(input) ?? [{ heading: null, values: input }]).map(
    ({ heading, values }) => ({ fields: fieldsOf(values), heading }),
  );
  return groups.some((group) => group.fields.length > 0) ? groups : [];
};
