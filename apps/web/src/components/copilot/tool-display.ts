import type { JsonValue } from "@repo/contract/crm/value-schema";
import { z } from "zod";

/**
 * How a copilot tool call reads in the conversation: present tense while it runs ("Searching
 * companies"), past tense once done, a failure line, and the question an approval asks. Built
 * from the tool name and its (possibly still streaming) input; unknown tools fall back to their
 * humanized name, so a tool added on the server shows up sensibly before this learns about it.
 */
export interface ToolDisplay {
  /** The approval question: "Update a record in companies?" */
  approval: string;
  /** The person said no: "Didn't update a record in companies". */
  denied: string;
  /** Finished: "Searched companies". */
  done: string;
  /** Failed: "Couldn't search companies". */
  failed: string;
  icon: ToolIcon;
  /** In progress: "Searching companies". */
  running: string;
}

export type ToolIcon = "database" | "file" | "plus" | "pencil" | "trash" | "zap" | "list" | "tool";

/** The input fields labels read; anything else in the input is ignored. */
const inputFields = z
  .object({
    actionId: z.string().optional(),
    object: z.string().optional(),
    recordIds: z.array(z.string()).optional(),
  })
  .partial();

/** `find-records` → `Find records`, `describe_workspace` → `Describe workspace`. */
export const humanize = (name: string) => {
  const words = name.replaceAll(/[-_/]+/gu, " ").trim();
  return words.length === 0 ? "Tool" : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

interface Phrase {
  /** "search companies" */
  base: string;
  /** "Searching companies" */
  gerund: string;
  icon: ToolIcon;
  /** "Searched companies" */
  past: string;
  /** Overrides the approval question built from `base`. */
  question?: string;
}

const capitalize = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const phrase = (
  verbs: { base: string; gerund: string; past: string },
  rest: string,
  icon: ToolIcon,
): Phrase => ({
  base: `${verbs.base} ${rest}`,
  gerund: `${verbs.gerund} ${rest}`,
  icon,
  past: `${verbs.past} ${rest}`,
});

const READ = { base: "read", gerund: "Reading", past: "Read" };
const SEARCH = { base: "search", gerund: "Searching", past: "Searched" };
const CREATE = { base: "create", gerund: "Creating", past: "Created" };
const UPDATE = { base: "update", gerund: "Updating", past: "Updated" };
const DELETE = { base: "delete", gerund: "Deleting", past: "Deleted" };
const LIST = { base: "list", gerund: "Listing", past: "Listed" };
const RUN = { base: "run", gerund: "Running", past: "Ran" };
const CHECK = { base: "check", gerund: "Checking", past: "Checked" };

const phraseFor = (toolName: string, fields: z.infer<typeof inputFields>): Phrase => {
  const object = fields.object?.trim() || "records";
  switch (toolName) {
    case "describe_workspace": {
      return phrase(READ, fields.object ? `the ${object} schema` : "the workspace", "database");
    }
    case "query_records": {
      return phrase(SEARCH, object, "database");
    }
    case "get_record": {
      return phrase(READ, `a record in ${object}`, "file");
    }
    case "create_record": {
      return phrase(CREATE, `a record in ${object}`, "plus");
    }
    case "update_record": {
      return phrase(UPDATE, `a record in ${object}`, "pencil");
    }
    case "delete_records": {
      const count = fields.recordIds?.length ?? 0;
      const noun = count === 1 ? "record" : "records";
      return phrase(DELETE, `${count > 0 ? count : "some"} ${noun} from ${object}`, "trash");
    }
    case "list_actions": {
      return phrase(LIST, "plugin actions", "list");
    }
    case "run_action": {
      const action = fields.actionId ? humanize(fields.actionId) : "a plugin action";
      return { ...phrase(RUN, action, "zap"), question: `Run ${action}?` };
    }
    case "get_run": {
      return phrase(CHECK, "a run", "zap");
    }
    default: {
      const name = humanize(toolName);
      return {
        base: `run ${name}`,
        gerund: `Running ${name}`,
        icon: "tool",
        past: `Ran ${name}`,
        question: `Allow ${name}?`,
      };
    }
  }
};

export const describeToolCall = (toolName: string, input?: JsonValue): ToolDisplay => {
  const fields = inputFields.safeParse(input).data ?? {};
  const words = phraseFor(toolName, fields);
  return {
    approval: words.question ?? `${capitalize(words.base)}?`,
    denied: `Didn't ${words.base}`,
    done: words.past,
    failed: `Couldn't ${words.base}`,
    icon: words.icon,
    running: words.gerund,
  };
};
