/**
 * The agent tools, derived from the contract: one per procedure agents may call (`callers:
 * "agents"`), named after its path (`records.updateMany` → `records_update_many`), titled by its
 * OpenAPI summary and described by its OpenAPI description (the agent description), with the
 * procedure's declared access, the input fields that carry secrets (`writeOnly`) and those that
 * hold free-form JSON (`freeForm`). The procedures only people may call are the excluded
 * operations, each with its `reason`; the public ones (`callers: "anyone"`) are neither, since
 * they act in no workspace.
 *
 * Client-safe: the MCP server and the copilot build their tools from it, the copilot's approval
 * cards and labels read it, and so do the docs; the web app reads what each write invalidates.
 */
import { getRouterContract, ProcedureContract } from "@orpc/contract";
import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess, PeopleAccess, ReadTarget } from "./access";
import { getAccess } from "./access";
import { workspaceInput } from "./base";
import type { JsonObject, JsonValue } from "./crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "./crm/value-schema";
import { accessAt, contract } from "./index";
import { pluralize, truncate } from "./text";

/** A procedure's place in the contract: `["records", "updateMany"]`. */
export type ProcedurePath = readonly [namespace: string, procedure: string];

/**
 * An agent's call of the procedure at `path` that has answered, and whether it failed (refused,
 * or held for approval).
 */
export interface AgentCall {
  failed: boolean;
  path: ProcedurePath;
}

export interface AgentToolInfo {
  access: AgentAccess;
  /** What the tool does and when to use it, for a model (the procedure's OpenAPI description). */
  description: string;
  /** Input fields (dotted paths) holding free-form JSON: what's in them isn't the tool's own. */
  freeForm: readonly string[];
  /** `records_update_many`: what MCP clients and the copilot call. */
  name: string;
  path: ProcedurePath;
  /** One line: the tool's title and the start of its approval card ("Remove a member"). */
  summary: string;
  /** Input fields (dotted paths) that carry a secret: masked wherever a call is shown. */
  writeOnly: readonly string[];
}

/** A procedure agents can't call, and why: what `instructions` and the docs tell them. */
interface ExcludedOperation {
  access: PeopleAccess;
  path: ProcedurePath;
  summary: string;
}

const snake = (name: string) => name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

/** The tool name of the procedure at `path`. */
export const toolNameOf = ([namespace, procedure]: ProcedurePath) =>
  `${snake(namespace)}_${snake(procedure)}`;

/** The schema inside optional, nullable and default wrappers. */
const unwrapped = (schema: z.ZodType): z.ZodType => {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    const inner = schema.unwrap();
    return inner instanceof z.ZodType ? unwrapped(inner) : schema;
  }
  return schema;
};

const isWriteOnly = (schema: z.ZodType): boolean => {
  if (schema.meta()?.writeOnly === true) {
    return true;
  }
  const inner = unwrapped(schema);
  return inner !== schema && isWriteOnly(inner);
};

/** A map of any JSON (`jsonObjectSchema`, record values), which a map of secrets isn't. */
const isFreeForm = (schema: z.ZodType) => {
  const inner = unwrapped(schema);
  return inner instanceof z.ZodRecord && inner.valueType === jsonValueSchema;
};

/**
 * Dotted paths of an object schema's fields that `matches`, through nested objects and the options
 * of unions (a discriminated union's: a connection's credentials), each path once.
 */
const fieldPaths = (
  schema: z.ZodType,
  matches: (field: z.ZodType) => boolean,
  prefix = "",
): string[] => {
  const inner = unwrapped(schema);
  if (inner instanceof z.ZodUnion) {
    return [
      ...new Set(
        inner.options.flatMap((option) =>
          option instanceof z.ZodType ? fieldPaths(option, matches, prefix) : [],
        ),
      ),
    ];
  }
  if (!(inner instanceof z.ZodObject)) {
    return [];
  }
  return Object.entries(inner.shape).flatMap(([key, field]: [string, z.ZodType]) =>
    matches(field) ? [`${prefix}${key}`] : fieldPaths(field, matches, `${prefix}${key}.`),
  );
};

const NO_INPUT = z.object({});

/**
 * A procedure's own input: its input schema besides `workspaceInput`, which an agent never sends
 * (its tool call acts in its credential's workspace, filled in before the call). Every procedure
 * declares at most one, a `z.object`; one that takes nothing else takes `{}`.
 */
export const ownInputOf = (procedure: AnyProcedureContract): z.ZodObject => {
  const [schema = NO_INPUT, ...more] = (procedure["~orpc"].inputSchemas ?? []).filter(
    (input) => input !== workspaceInput,
  );
  if (!(schema instanceof z.ZodObject) || more.length > 0) {
    throw new Error("Every procedure takes at most one z.object input of its own.");
  }
  return schema;
};

interface WalkedProcedure {
  path: ProcedurePath;
  procedure: AnyProcedureContract;
}

const procedures = (): WalkedProcedure[] =>
  Object.entries(contract).flatMap(([namespace, router]) =>
    Object.entries(router).flatMap(([name, procedure]) =>
      procedure instanceof ProcedureContract
        ? [{ path: [namespace, name] as const, procedure }]
        : [],
    ),
  );

interface Catalog {
  excluded: readonly ExcludedOperation[];
  tools: readonly AgentToolInfo[];
}

const buildCatalog = (): Catalog => {
  const tools: AgentToolInfo[] = [];
  const excluded: ExcludedOperation[] = [];
  for (const { path, procedure } of procedures()) {
    const access = getAccess(procedure);
    if (!access) {
      throw new Error(`${path.join(".")} declares no access.`);
    }
    const meta = getOpenAPIMeta(procedure);
    const summary = meta?.summary ?? path.join(".");
    if (access.callers === "people") {
      excluded.push({ access, path, summary });
    } else if (access.callers === "agents") {
      const input = ownInputOf(procedure);
      tools.push({
        access,
        description: meta?.description ?? "",
        freeForm: fieldPaths(input, isFreeForm),
        name: toolNameOf(path),
        path,
        summary,
        writeOnly: fieldPaths(input, isWriteOnly),
      });
    }
  }
  return { excluded, tools };
};

let built: Catalog | null = null;

/** Built on first use, once per process (or page). */
const catalog = () => {
  built ??= buildCatalog();
  return built;
};

/** Every agent tool, in contract order. */
export const agentCatalog = (): readonly AgentToolInfo[] => catalog().tools;

/** The procedures only people may call, each with its `reason`. */
export const excludedOperations = (): readonly ExcludedOperation[] => catalog().excluded;

/** The agent tool named `name`, if there is one. */
export const agentToolNamed = (name: string): AgentToolInfo | undefined =>
  catalog().tools.find((tool) => tool.name === name);

/** The procedure contract at `path`. */
export const procedureAt = (path: ProcedurePath): AnyProcedureContract => {
  const procedure = getRouterContract(contract, path);
  if (!(procedure instanceof ProcedureContract)) {
    throw new TypeError(`No procedure at ${path.join(".")}.`);
  }
  return procedure;
};

/**
 * The reads a finished call of the procedure at `path` may have changed (its access's
 * `invalidates`): none for a read, or a path that names no procedure.
 */
export const invalidationsOf = (path: readonly string[]): readonly ReadTarget[] => {
  const declared = accessAt(path);
  return declared?.kind === "write" ? declared.invalidates : [];
};

/** Whether a finished call of the procedure at `path` took the person out of the workspace. */
export const leavesWorkspace = (path: readonly string[]): boolean => {
  const declared = accessAt(path);
  return declared?.kind === "write" && declared.leavesWorkspace === true;
};

/** Who holds each scope: a member's role reaches write. */
const HOLDERS_NOTE = { admin: "Owners and admins only.", read: "", write: "" } as const;

/** The line every tool description ends with: the scope a credential needs and who may call it. */
const accessNote = ({ ownerOnly, scope }: AgentAccess) =>
  [`Scope: ${scope}.`, ownerOnly === true ? "Owners only." : HOLDERS_NOTE[scope]]
    .filter(Boolean)
    .join(" ");

/** What an agent reads as the tool's description: the agent description and the access line. */
export const toolDescription = (tool: AgentToolInfo) =>
  [tool.description, accessNote(tool.access)].filter(Boolean).join("\n\n");

// ─── how a call reads ───────────────────────────────────────────────────────

/**
 * The input fields that name what a call acts on, in the order they are told: the human names
 * agent inputs take (an object's slug, a member's email, a data source's name). None of them is
 * ever a secret (`writeOnly`), which the catalog's tests check. The inputs in `NESTED_SUBJECTS`
 * are read the same way.
 */
export const SUBJECT_FIELDS = [
  "pluginId",
  "actionId",
  "surface",
  "object",
  "attribute",
  "attributeId",
  "view",
  "label",
  "labelPlural",
  "dataSource",
  "key",
  "app",
  "email",
  "role",
  "name",
  "confirmName",
  "enabled",
  "recordId",
  "job",
] as const;

/** Inputs whose list length is the subject ("3 records"). */
const COUNTED_FIELDS = {
  activityIds: "change",
  objects: "object",
  ops: "change",
  panels: "section",
  recordIds: "record",
  records: "record",
  tables: "table",
  updates: "record",
  views: "view",
};

/** Objects inside an input that name what it acts on: a plugin action's, a workspace plugin. */
const NESTED_SUBJECTS = ["target", "manifest"] as const;

const MAX_SUBJECT_PART = 80;

const textSchema = z.string().trim().min(1);
const flagSchema = z.boolean();
const listSchema = z.array(jsonValueSchema);

/** One subject field as told: its text, `on`/`off` for `enabled`, or nothing. */
const subjectPart = (field: (typeof SUBJECT_FIELDS)[number], value: JsonValue | undefined) => {
  const text = textSchema.safeParse(value);
  if (text.success) {
    return truncate(text.data, MAX_SUBJECT_PART);
  }
  const flag = flagSchema.safeParse(value);
  if (!flag.success) {
    return null;
  }
  if (field === "enabled") {
    return flag.data ? "on" : "off";
  }
  return String(flag.data);
};

const subjectParts = (fields: Readonly<JsonObject>): string[] => {
  const parts: string[] = [];
  for (const field of SUBJECT_FIELDS) {
    const part = subjectPart(field, fields[field]);
    if (part !== null) {
      parts.push(part);
    }
  }
  for (const [field, noun] of Object.entries(COUNTED_FIELDS)) {
    const count = listSchema.safeParse(fields[field]).data?.length ?? 0;
    if (count > 0) {
      parts.push(pluralize(count, noun));
    }
  }
  return parts;
};

/**
 * What a call acts on, in a few words, from its (possibly partial) input: the object, attribute,
 * member, plugin, data source or name it gives, and how many records. Empty when the input names
 * nothing. Never a `writeOnly` field.
 */
export const callSubject = (input: JsonValue | undefined): string => {
  const fields = jsonObjectSchema.safeParse(input).data;
  if (!fields) {
    return "";
  }
  const nested = NESTED_SUBJECTS.flatMap((field) => {
    const inner = jsonObjectSchema.safeParse(fields[field]).data;
    return inner ? subjectParts(inner) : [];
  });
  return [...subjectParts(fields), ...nested].join(" · ");
};

/** A call as one line: the tool's summary and its subject ("Remove a member: ada@acme.com"). */
export const callTitle = (tool: Pick<AgentToolInfo, "summary">, input: JsonValue | undefined) => {
  const subject = callSubject(input);
  return subject ? `${tool.summary}: ${subject}` : tool.summary;
};

/** The mask a `writeOnly` value shows as. */
export const WRITE_ONLY_MASK = "••••••";

/** A secret as shown: a value masked, a map of them masked value by value, null (a clear) kept. */
const masked = (value: JsonValue): JsonValue => {
  if (value === null) {
    return null;
  }
  const map = jsonObjectSchema.safeParse(value).data;
  return map
    ? Object.fromEntries(Object.entries(map).map(([key, inner]) => [key, masked(inner)]))
    : WRITE_ONLY_MASK;
};

/**
 * An input as it may be shown (approval cards, traces, labels): every `writeOnly` field of the
 * tool masked. Other values pass through.
 */
export const maskWriteOnly = (
  tool: Pick<AgentToolInfo, "writeOnly">,
  input: JsonValue | undefined,
): JsonValue | undefined => {
  const mask = (value: JsonValue, path: string): JsonValue => {
    if (tool.writeOnly.includes(path)) {
      return masked(value);
    }
    const fields = jsonObjectSchema.safeParse(value).data;
    if (!fields) {
      return value;
    }
    return Object.fromEntries(
      Object.entries(fields).map(([key, inner]) => [
        key,
        mask(inner, path ? `${path}.${key}` : key),
      ]),
    );
  };
  return input === undefined ? undefined : mask(input, "");
};
