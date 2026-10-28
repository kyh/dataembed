import { agentToolNamed, callTitle, maskWriteOnly } from "@repo/contract/agent-catalog";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

/**
 * How a copilot tool call reads in the conversation, built from the contract's agent catalog
 * (`agentCatalog`) and the call's (possibly still streaming) input: the tool's summary and what
 * the call acts on ("Remove a member: ada@acme.com"), in each state of the call, the caution style
 * of a destructive tool, and the input with every secret (`writeOnly`) masked. A tool the catalog
 * doesn't know reads as its humanized name.
 */
export interface ToolDisplay {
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

/** `find-records` → `Find records`, `load_skill` → `Load skill`. */
export const humanize = (name: string) => {
  const words = name.replaceAll(/[-_/]+/gu, " ").trim();
  return words.length === 0 ? "Tool" : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

export const describeToolCall = (toolName: string, input?: JsonValue): ToolDisplay => {
  const tool = agentToolNamed(toolName);
  if (!tool) {
    const name = humanize(toolName);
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
export interface ProposedRecord {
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
