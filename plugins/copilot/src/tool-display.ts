import { agentToolNamed, callTitle } from "@repo/contract/agent-catalog";
import { SCREEN_SHOW_TOOL } from "@repo/contract/agent/screen-show";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { hasRun } from "@repo/contract/approval/approval-schema";
import { humanize, keyLabel } from "@repo/contract/text";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject, isText, jsonObjectSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

interface ToolDisplay {
  approval: string;
  denied: string;
  done: string;
  failed: string;
  icon: ToolIcon;
  running: string;
  stopped: string;
}

/** A call's line, by where it stands. */
export type ToolLabel = Exclude<keyof ToolDisplay, "icon">;

export type ToolIcon = "read" | "add" | "change" | "outside" | "tool";

/**
 * Where a tool call stands, from the thread's data, never a timer; `denied` is one a person
 * refused, `stopped` one cut short, which may or may not have taken effect.
 */
export type ToolStatus = "pending" | "running" | "done" | "error" | "denied" | "stopped";

const SCREEN_SHOW_DISPLAY = {
  approval: "Show it on your screen?",
  denied: "Didn't show it",
  done: "Showed it on your screen",
  failed: "Couldn't show it",
  icon: "read",
  running: "Showing it on your screen…",
  stopped: "Stopped showing it",
} satisfies ToolDisplay;

export const describeToolCall = (toolName: string, input: JsonObject) => {
  const tool = agentToolNamed(toolName);

  if (toolName === SCREEN_SHOW_TOOL) {
    return SCREEN_SHOW_DISPLAY;
  }

  if (!tool) {
    const name = humanize(toolName) || "Tool";

    return {
      approval: `Allow ${name}?`,
      denied: `Didn't run ${name}`,
      done: `Ran ${name}`,
      failed: `Couldn't run ${name}`,
      icon: "tool",
      running: `Running ${name}`,
      stopped: `Stopped ${name}`,
    } satisfies ToolDisplay;
  }

  const title = callTitle(tool, input);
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
    done: title,
    failed: `Failed: ${title}`,
    icon,
    running: `${title}…`,
    stopped: `Stopped: ${title}`,
  } satisfies ToolDisplay;
};

interface ProposedRecord {
  heading: string | null;
  recordId?: string;
  values: JsonObject;
}

const proposedInput = z.object({
  records: z.array(z.object({ recordId: z.string().optional(), values: jsonObjectSchema })).min(1),
});

const proposedRecords = (input: JsonObject) => {
  const parsed = proposedInput.safeParse(input);

  if (!parsed.success) {
    return null;
  }

  const { records } = parsed.data;

  return records.map((record, index) => ({
    ...record,
    heading: records.length === 1 ? null : `Record ${index + 1} of ${records.length}`,
  })) satisfies ProposedRecord[];
};

export type ApprovalValue =
  | { fields: readonly ApprovalField[]; kind: "fields" }
  | { items: readonly ApprovalValue[]; kind: "list" }
  | { kind: "none"; text: string }
  | { kind: "text"; text: string };

interface ApprovalField {
  key: string;
  label: string;
  value: ApprovalValue;
}

const labelled = (
  fields: readonly (readonly [key: string, value: JsonValue])[],
  read: (key: string, value: JsonValue) => ApprovalValue,
) => {
  const labels = fields.map(([key]) => keyLabel(key));

  return fields.map(([key, value]) => {
    const label = keyLabel(key);

    return {
      key,
      label: labels.indexOf(label) === labels.lastIndexOf(label) ? label : key,
      value: read(key, value),
    };
  });
};

const CLEAR: ApprovalValue = { kind: "none", text: "(clear)" };
const NONE: ApprovalValue = { kind: "none", text: "(none)" };

const approvalValue: (
  value: JsonValue,
  path: string | null,
  freeForm?: readonly string[],
) => ApprovalValue = (value: JsonValue, path: string | null, freeForm: readonly string[] = []) => {
  if (value === null) {
    return (path === null ? { kind: "none", text: "(null)" } : CLEAR) satisfies ApprovalValue;
  }

  if (isText(value)) {
    return (
      value.trim() === "" ? { kind: "none", text: "(blank)" } : { kind: "text", text: value }
    ) satisfies ApprovalValue;
  }

  if (Array.isArray(value)) {
    return (
      value.length === 0
        ? NONE
        : { items: value.map((item) => approvalValue(item, path, freeForm)), kind: "list" }
    ) satisfies ApprovalValue;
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

    return (fields.length === 0 ? NONE : { fields, kind: "fields" }) satisfies ApprovalValue;
  }

  if (value === true || value === false) {
    return { kind: "text", text: value ? "Yes" : "No" } satisfies ApprovalValue;
  }

  return { kind: "text", text: String(value) } satisfies ApprovalValue;
};

const fieldsOf = (input: JsonObject, freeForm: readonly string[]) => {
  const value = approvalValue(input, "", freeForm);

  return value.kind === "fields" ? value.fields : [];
};

const recordFields = ({ recordId, values }: ProposedRecord) => {
  const entries = Object.entries(values);

  const fields = labelled(
    recordId === undefined ? entries : [["recordId", recordId], ...entries],
    (_key, value) => (value === null ? CLEAR : approvalValue(value, null)),
  );

  return (
    entries.length > 0 ? fields : [...fields, { key: "values", label: "Values", value: NONE }]
  ) satisfies readonly ApprovalField[];
};

/** Every value whole, since the person approves exactly these. */
export const approvalGroups = (toolName: string, input: JsonObject) => {
  const freeForm = agentToolNamed(toolName)?.freeForm ?? [];
  const records = proposedRecords(input);

  const around = records
    ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== "records"))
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
  status: ToolStatus;
}

const byName = ({ decidedByName }: { decidedByName: string | null }) =>
  decidedByName !== null && decidedByName !== "" ? ` by ${decidedByName}` : "";

const ranOutcome = (approval: Extract<Approval, { status: "allowed" | "approved" }>) => {
  const { run } = approval;

  switch (run.state) {
    case "succeeded": {
      return {
        note: `Allowed${byName(approval)}: ${run.outcome ?? "it ran."}`,
        status: "done",
      } satisfies HeldOutcome;
    }

    case "running": {
      return {
        note: `Allowed${byName(approval)}: it's running.`,
        status: "running",
      } satisfies HeldOutcome;
    }

    case "failed": {
      return {
        note: `Allowed, but the change failed: ${run.error}`,
        status: "error",
      } satisfies HeldOutcome;
    }

    case "unknown": {
      return {
        note: `Allowed${byName(approval)}, but it stopped before saying whether it ran.`,
        status: "pending",
      } satisfies HeldOutcome;
    }

    default: {
      const exhaustive: never = run;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const RUNNING_POLL_MS = 5000;

const WAITING_POLL_MS = 30_000;

/**
 * How often a held call asks again: while it waits, someone may decide it elsewhere or it may
 * expire; while it runs, it may finish.
 */
export const heldRefetchMs = (approval: Approval | undefined) => {
  if (approval?.status === "pending") {
    return WAITING_POLL_MS;
  }

  return approval !== undefined && hasRun(approval) && approval.run.state === "running"
    ? RUNNING_POLL_MS
    : false;
};

/** What became of a held call: its row's status and the line under it. */
export const heldOutcome = (approval: Approval) => {
  switch (approval.status) {
    case "pending": {
      const { approve, reject } = approval.decide;

      return {
        note:
          !approve.ok && reject.ok
            ? approve.reason
            : `It can't be undone, so it waits for an owner or admin to allow it in ${AI_SETTINGS_LOCATION}.`,
        status: "pending",
      } satisfies HeldOutcome;
    }

    case "approved":
    case "allowed": {
      return ranOutcome(approval);
    }

    case "rejected": {
      return {
        note: `Denied${byName(approval)}: it won't run.`,
        status: "denied",
      } satisfies HeldOutcome;
    }

    case "expired": {
      return {
        note: "Nobody allowed it in time: it didn't run.",
        status: "denied",
      } satisfies HeldOutcome;
    }

    default: {
      const exhaustive: never = approval;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** What Always allow on a held call's card means: this thread stops asking for that tool. */
export const alwaysAllowNote = (toolName: string) => {
  const title = agentToolNamed(toolName)?.summary ?? (humanize(toolName) || "this tool");

  return `Always allow “${title}” in this thread: it won't ask again.`;
};
