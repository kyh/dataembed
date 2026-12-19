import { getRouterContract, ProcedureContract } from "@orpc/contract";
import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess, PeopleAccess } from "./access.ts";
import { getAccess } from "./access.ts";
import { workspaceInput } from "./base.ts";
import { accessAt, contract } from "./index.ts";
import type { ProcedurePath } from "./procedure-path.ts";
import { procedureNameOf } from "./procedure-path.ts";
import { pluralize, truncate } from "./text.ts";
import type { JsonObject, JsonValue } from "./value/value-schema.ts";
import { isJsonObject, isText, jsonValueSchema } from "./value/value-schema.ts";
import { unwrapped } from "./zod-walk.ts";

/** `failed`: refused, or broke. */
export interface AgentCall {
  failed: boolean;
  path: ProcedurePath;
}

export interface AgentToolInfo {
  access: AgentAccess;
  description: string;
  /** Dotted input paths holding free-form JSON: what's in them isn't the tool's own. */
  freeForm: readonly string[];
  /** Listed up front; every other tool is found by search, and called the same. */
  listed: boolean;
  name: string;
  path: ProcedurePath;
  summary: string;
  /** Dotted input paths that carry a secret: masked wherever a call is shown. */
  writeOnly: readonly string[];
}

interface ExcludedOperation {
  access: PeopleAccess;
  path: ProcedurePath;
  summary: string;
}

const snake = (name: string) => name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

export const toolNameOf = ([namespace, procedure]: ProcedurePath) =>
  `${snake(namespace)}_${snake(procedure)}`;

const isWriteOnly: (schema: z.core.$ZodType) => boolean = (schema: z.core.$ZodType) => {
  if (z.globalRegistry.get(schema)?.writeOnly === true) {
    return true;
  }

  const inner = unwrapped(schema);

  return inner !== schema && isWriteOnly(inner);
};

const isFreeForm = (schema: z.core.$ZodType) => {
  const inner = unwrapped(schema);

  return inner instanceof z.ZodRecord && inner.valueType === jsonValueSchema;
};

const inputPaths: (
  schema: z.ZodType,
  matches: (property: z.ZodType) => boolean,
  prefix?: string,
) => string[] = (schema: z.ZodType, matches: (property: z.ZodType) => boolean, prefix = "") => {
  const inner = unwrapped(schema);

  if (inner instanceof z.ZodUnion) {
    return [
      ...new Set(
        inner.options.flatMap((option) =>
          option instanceof z.ZodType ? inputPaths(option, matches, prefix) : [],
        ),
      ),
    ];
  }

  if (inner instanceof z.ZodArray) {
    return inner.element instanceof z.ZodType ? inputPaths(inner.element, matches, prefix) : [];
  }

  if (!(inner instanceof z.ZodObject)) {
    return [];
  }

  return Object.entries(inner.shape).flatMap(([key, property]: [string, z.ZodType]) =>
    matches(property) ? [`${prefix}${key}`] : inputPaths(property, matches, `${prefix}${key}.`),
  ) satisfies string[];
};

/** The everyday work: reading, searching and changing records, SQL reads, undo and approvals. */
export const LISTED_PROCEDURES: ReadonlySet<string> = new Set([
  "workspaces.describe",
  "records.search",
  "records.list",
  "records.get",
  "records.create",
  "records.update",
  "records.delete",
  "sql.query",
  "activity.list",
  "activity.addNote",
  "activity.undo",
  "approvals.get",
]);

const NO_INPUT = z.object({});

/** Without `workspaceInput`: an agent's call acts in its credential's workspace. */
export const ownInputOf = (procedure: AnyProcedureContract) => {
  const [schema = NO_INPUT, ...more] = (procedure["~orpc"].inputSchemas ?? []).filter(
    (input) => input !== workspaceInput,
  );

  if (!(schema instanceof z.ZodObject) || more.length > 0) {
    throw new Error("Every procedure takes at most one z.object input of its own.");
  }

  return schema;
};

const procedures = () =>
  Object.entries(contract).flatMap(([namespace, router]) =>
    Object.entries(router).flatMap(([name, procedure]) =>
      procedure instanceof ProcedureContract
        ? [{ path: [namespace, name] as const, procedure }]
        : [],
    ),
  );

interface Catalog {
  byName: ReadonlyMap<string, AgentToolInfo>;
  byProcedure: ReadonlyMap<string, AgentToolInfo>;
  excluded: readonly ExcludedOperation[];
  tools: readonly AgentToolInfo[];
}

const buildCatalog = () => {
  const tools: AgentToolInfo[] = [];
  const excluded: ExcludedOperation[] = [];

  for (const { path, procedure } of procedures()) {
    const access = getAccess(procedure);

    if (!access) {
      throw new Error(`${procedureNameOf(path)} declares no access.`);
    }

    const meta = getOpenAPIMeta(procedure);
    const summary = meta?.summary ?? procedureNameOf(path);

    if (access.callers === "people") {
      excluded.push({ access, path, summary });
    } else if (access.callers === "agents") {
      const input = ownInputOf(procedure);
      tools.push({
        access,
        description: meta?.description ?? "",
        freeForm: inputPaths(input, isFreeForm),
        listed: LISTED_PROCEDURES.has(procedureNameOf(path)),
        name: toolNameOf(path),
        path,
        summary,
        writeOnly: inputPaths(input, isWriteOnly),
      });
    }
  }

  return {
    byName: new Map(tools.map((tool) => [tool.name, tool])),
    byProcedure: new Map(tools.map((tool) => [procedureNameOf(tool.path), tool])),
    excluded,
    tools,
  } satisfies Catalog;
};

let built: Catalog | null = null;

const catalog = () => {
  built ??= buildCatalog();

  return built;
};

export const agentCatalog = () => catalog().tools;

export const excludedOperations = () => catalog().excluded;

export const agentToolNamed = (name: string) => catalog().byName.get(name);

/** By its procedure's dotted name (`records.list`), as approvals and frames store it. */
export const agentToolAt = (procedure: string) => catalog().byProcedure.get(procedure);

export const procedureAt = (path: ProcedurePath) => {
  const procedure = getRouterContract(contract, path);

  if (!(procedure instanceof ProcedureContract)) {
    throw new TypeError(`No procedure at ${procedureNameOf(path)}.`);
  }

  return procedure;
};

export const invalidationsOf = (path: readonly string[]) => {
  const declared = accessAt(path);

  return declared?.kind === "write" ? declared.invalidates : [];
};

export const leavesWorkspace = (path: readonly string[]) => {
  const declared = accessAt(path);

  return declared?.kind === "write" && declared.leavesWorkspace === true;
};

const HOLDERS_NOTE = { admin: "Owners and admins only.", read: "", write: "" } as const;

const accessNote = ({ ownerOnly, scope }: AgentAccess) =>
  [`Scope: ${scope}.`, ownerOnly === true ? "Owners only." : HOLDERS_NOTE[scope]]
    .filter(Boolean)
    .join(" ");

export const toolDescription = (tool: AgentToolInfo) =>
  [tool.description, accessNote(tool.access)].filter(Boolean).join("\n\n");

/** In the order a call tells them; never a `writeOnly` key (the catalog's tests check). */
export const SUBJECT_KEYS = [
  "pluginId",
  "actionId",
  "surface",
  "object",
  "field",
  "view",
  "query",
  "label",
  "labelPlural",
  "dataSource",
  "demo",
  "key",
  "app",
  "email",
  "role",
  "name",
  "model",
  "confirmName",
  "enabled",
  "recordId",
  "jobId",
  "automationId",
  "viewLinkId",
  "mcpServer",
  "bridge",
] as const;

const COUNTED_KEYS = {
  activityIds: "change",
  fields: "field",
  layouts: "layout",
  objects: "object",
  ops: "change",
  panels: "section",
  plugins: "plugin",
  recordIds: "record",
  records: "record",
  tables: "table",
  views: "view",
};

const NESTED_SUBJECTS = ["target", "manifest", "document"] as const;

const MAX_SUBJECT_PART = 80;

const isFlag = (value: JsonValue): value is boolean => typeof value === "boolean";

const textPart = (value: JsonValue) =>
  isText(value) && value.trim() !== "" ? truncate(value.trim(), MAX_SUBJECT_PART) : null;

const subjectPart = (key: (typeof SUBJECT_KEYS)[number], value: JsonValue) => {
  const text = textPart(value);

  if (text !== null) {
    return text;
  }

  if (!isFlag(value)) {
    return null;
  }

  if (key === "enabled") {
    return value ? "on" : "off";
  }

  return String(value);
};

const countedPart = (items: readonly JsonValue[], noun: string) => {
  const [only] = items;

  const recordId =
    items.length === 1 && only !== undefined && isJsonObject(only) ? only.recordId : undefined;

  const named = recordId === undefined ? null : textPart(recordId);

  return named ?? pluralize(items.length, noun);
};

const subjectParts = (input: Readonly<JsonObject>) => {
  const parts: string[] = [];

  for (const key of SUBJECT_KEYS) {
    const value = input[key];
    const part = value === undefined ? null : subjectPart(key, value);

    if (part !== null) {
      parts.push(part);
    }
  }

  for (const [key, noun] of Object.entries(COUNTED_KEYS)) {
    const value = input[key];

    if (Array.isArray(value) && value.length > 0) {
      parts.push(countedPart(value, noun));
    }
  }

  return parts;
};

export const callSubject = (input: JsonValue | undefined) => {
  if (input === undefined || !isJsonObject(input)) {
    return "";
  }

  const nested = NESTED_SUBJECTS.flatMap((key) => {
    const inner = input[key];

    return inner !== undefined && isJsonObject(inner) ? subjectParts(inner) : [];
  });

  return [...subjectParts(input), ...nested].join(" · ");
};

export const callTitle = (tool: Pick<AgentToolInfo, "summary">, input: JsonValue | undefined) => {
  const subject = callSubject(input);

  return subject ? `${tool.summary}: ${subject}` : tool.summary;
};

export const WRITE_ONLY_MASK = "••••••";

export const maskWriteOnly = (
  tool: Pick<AgentToolInfo, "writeOnly">,
  input: JsonValue | undefined,
) => {
  const mask: (value: JsonValue, path: string) => JsonValue = (value: JsonValue, path: string) => {
    if (tool.writeOnly.includes(path)) {
      return WRITE_ONLY_MASK;
    }

    if (!isJsonObject(value)) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        mask(inner, path ? `${path}.${key}` : key),
      ]),
    );
  };

  return input === undefined ? undefined : mask(input, "");
};
