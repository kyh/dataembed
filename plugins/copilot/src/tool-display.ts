import type { TraceStatus } from "@repo/ui/components/ai/trace";

import { agentToolNamed, callTitle, maskWriteOnly } from "@repo/contract/agent-catalog";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isJsonObject, isText, jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { humanize } from "@repo/contract/text";
import { z } from "zod";

interface ToolDisplay {
  approval: string;
  denied: string;
  destructive: boolean;
  done: string;
  failed: string;
  icon: ToolIcon;
  /** Secrets masked. */
  input: JsonValue | undefined;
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

interface ProposedRecord {
  heading: string | null;
  recordId?: string;
  values: JsonObject;
}

const valuesOf = z.object({ values: jsonObjectSchema });
const proposedInput = z.union([
  z.object({ records: z.array(valuesOf).min(1) }),
  z.object({ updates: z.array(valuesOf.extend({ recordId: z.string() })).min(1) }),
  valuesOf,
]);

/** Pass the input as shown (`ToolDisplay.input`): secrets masked. */
export const proposedRecords = (input?: JsonValue): ProposedRecord[] | null => {
  const parsed = proposedInput.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  const { data } = parsed;
  if ("values" in data) {
    return [{ heading: null, values: data.values }];
  }
  const records = "records" in data ? data.records : data.updates;
  return records.map((record, index) => ({
    ...record,
    heading: records.length === 1 ? null : `Record ${index + 1} of ${records.length}`,
  }));
};

export type ApprovalValue =
  | { fields: readonly ApprovalField[]; kind: "fields" }
  | { items: readonly ApprovalValue[]; kind: "list" }
  | { kind: "none"; text: string }
  | { kind: "text"; text: string };

export interface ApprovalField {
  key: string;
  label: string;
  value: ApprovalValue;
}

interface ApprovalGroup {
  fields: readonly ApprovalField[];
  heading: string | null;
}

/**
 * Words `humanize` would spell as a name: "apiKey" reads "API key", "recordIds" "Record IDs". Word
 * ends by Unicode, as `\b` sees one at any non-ASCII letter: "Idée" holds no "ID".
 */
const INITIALISMS = /(?<![\p{L}\p{M}\p{N}])(?:api|ca|id|ssl|url)(?=s?(?![\p{L}\p{M}\p{N}]))/giu;

const fieldLabel = (key: string) =>
  humanize(key).replaceAll(INITIALISMS, (word) => word.toUpperCase());

/** Keys that would read alike keep their spelling, or nothing tells them apart. */
const labelled = (
  fields: readonly (readonly [key: string, value: JsonValue])[],
  read: (key: string, value: JsonValue) => ApprovalValue,
): ApprovalField[] => {
  const labels = fields.map(([key]) => fieldLabel(key));
  return fields.map(([key, value]) => {
    const label = fieldLabel(key);
    return {
      key,
      label: labels.indexOf(label) === labels.lastIndexOf(label) ? label : key,
      value: read(key, value),
    };
  });
};

const CLEAR: ApprovalValue = { kind: "none", text: "(clear)" };
const NONE: ApprovalValue = { kind: "none", text: "(none)" };

/**
 * `path` null is inside free-form JSON (`freeForm` names where that starts): its keys are data,
 * spelled as written, and its null is stored, where a field's null clears it.
 */
const approvalValue = (
  value: JsonValue,
  path: string | null,
  freeForm: readonly string[] = [],
): ApprovalValue => {
  if (value === null) {
    return path === null ? { kind: "none", text: "(null)" } : CLEAR;
  }
  if (isText(value)) {
    return value.trim() === "" ? { kind: "none", text: "(blank)" } : { kind: "text", text: value };
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? NONE
      : { items: value.map((item) => approvalValue(item, path, freeForm)), kind: "list" };
  }
  if (isJsonObject(value)) {
    const fields =
      path === null || freeForm.includes(path)
        ? Object.entries(value).map(([key, inner]) => ({
            key,
            label: key,
            value: approvalValue(inner, null),
          }))
        : labelled(Object.entries(value), (key, inner) =>
            approvalValue(inner, path === "" ? key : `${path}.${key}`, freeForm),
          );
    return fields.length === 0 ? NONE : { fields, kind: "fields" };
  }
  if (value === true || value === false) {
    return { kind: "text", text: value ? "Yes" : "No" };
  }
  return { kind: "text", text: String(value) };
};

const fieldsOf = (
  input: JsonValue | undefined,
  freeForm: readonly string[],
): readonly ApprovalField[] => {
  if (input === undefined) {
    return [];
  }
  const value = approvalValue(input, "", freeForm);
  if (value.kind === "fields") {
    return value.fields;
  }
  return isJsonObject(input) ? [] : [{ key: "input", label: "Input", value }];
};

/** A record's fields: an attribute is one, so a null clears it; its value can be any JSON. */
const recordFields = ({ recordId, values }: ProposedRecord): readonly ApprovalField[] => {
  const attributes = Object.entries(values);
  const fields = labelled(
    recordId === undefined ? attributes : [["recordId", recordId], ...attributes],
    (_key, value) => (value === null ? CLEAR : approvalValue(value, null)),
  );
  return attributes.length > 0
    ? fields
    : [...fields, { key: "values", label: "Values", value: NONE }];
};

const RECORD_FIELDS: ReadonlySet<string> = new Set(["records", "updates", "values"]);

/**
 * Every value whole, since the person approves exactly these. Pass the input as shown
 * (`ToolDisplay.input`): secrets masked.
 */
export const approvalGroups = (toolName: string, input?: JsonValue): ApprovalGroup[] => {
  const freeForm = agentToolNamed(toolName)?.freeForm ?? [];
  const records = proposedRecords(input);
  const around =
    records && input !== undefined && isJsonObject(input)
      ? Object.fromEntries(Object.entries(input).filter(([key]) => !RECORD_FIELDS.has(key)))
      : input;
  return [
    { fields: fieldsOf(around, freeForm), heading: null },
    ...(records ?? []).map((record) => ({
      fields: recordFields(record),
      heading: record.heading,
    })),
  ].filter((group) => group.fields.length > 0);
};

interface HeldOutcome {
  note: string;
  status: TraceStatus;
}

const byName = ({ decidedByName }: { decidedByName: string | null }) =>
  decidedByName ? ` by ${decidedByName}` : "";

const approvedOutcome = (approval: Extract<Approval, { status: "approved" }>): HeldOutcome => {
  const { run } = approval;
  switch (run.state) {
    case "succeeded": {
      return { note: `Approved${byName(approval)}: it ran.`, status: "done" };
    }
    case "running": {
      return { note: `Approved${byName(approval)}: it's running.`, status: "running" };
    }
    case "failed": {
      return { note: `Approved, but the change failed: ${run.error}`, status: "error" };
    }
    case "unknown": {
      return {
        note: `Approved${byName(approval)}, but it stopped before saying whether it ran.`,
        status: "pending",
      };
    }
    default: {
      throw run satisfies never;
    }
  }
};

/** What became of a held call: its row's status and the line under it. */
export const heldOutcome = (approval: Approval): HeldOutcome => {
  switch (approval.status) {
    case "pending": {
      const { approve, reject } = approval.decide;
      return {
        note:
          !approve.ok && reject.ok
            ? approve.reason
            : `It can't be undone, so it waits for an owner or admin to approve it in ${AI_SETTINGS_LOCATION}.`,
        status: "pending",
      };
    }
    case "approved": {
      return approvedOutcome(approval);
    }
    case "rejected": {
      return { note: `Rejected${byName(approval)}: it won't run.`, status: "denied" };
    }
    case "expired": {
      return { note: "Nobody approved it in time: it didn't run.", status: "denied" };
    }
    default: {
      throw approval satisfies never;
    }
  }
};
