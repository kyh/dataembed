import { getRouterContract, ProcedureContract } from "@orpc/contract";
import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess, PeopleAccess } from "./access";
import { getAccess } from "./access";
import { workspaceInput } from "./base";
import type { JsonObject, JsonValue } from "./crm/value-schema";
import { isJsonObject, isText, jsonValueSchema } from "./crm/value-schema";
import { accessAt, contract } from "./index";
import type { ProcedurePath } from "./procedure-path";
import { procedureNameOf } from "./procedure-path";
import { pluralize, truncate } from "./text";
import { unwrapped } from "./zod-walk";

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

const fieldPaths: (
  schema: z.ZodType,
  matches: (field: z.ZodType) => boolean,
  prefix?: string,
) => string[] = (schema: z.ZodType, matches: (field: z.ZodType) => boolean, prefix = "") => {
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

  if (inner instanceof z.ZodArray) {
    return inner.element instanceof z.ZodType ? fieldPaths(inner.element, matches, prefix) : [];
  }

  if (!(inner instanceof z.ZodObject)) {
    return [];
  }

  return Object.entries(inner.shape).flatMap(([key, field]: [string, z.ZodType]) =>
    matches(field) ? [`${prefix}${key}`] : fieldPaths(field, matches, `${prefix}${key}.`),
  ) satisfies string[];
};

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
        freeForm: fieldPaths(input, isFreeForm),
        name: toolNameOf(path),
        path,
        summary,
        writeOnly: fieldPaths(input, isWriteOnly),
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

/** In the order a call tells them; never a `writeOnly` field (the catalog's tests check). */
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
  "model",
  "confirmName",
  "enabled",
  "recordId",
  "job",
] as const;

const COUNTED_FIELDS = {
  activityIds: "change",
  objects: "object",
  ops: "change",
  panels: "section",
  recordIds: "record",
  records: "record",
  tables: "table",
  views: "view",
};

const NESTED_SUBJECTS = ["target", "manifest"] as const;

const MAX_SUBJECT_PART = 80;

const isFlag = (value: JsonValue): value is boolean => typeof value === "boolean";

const textPart = (value: JsonValue) =>
  isText(value) && value.trim() !== "" ? truncate(value.trim(), MAX_SUBJECT_PART) : null;

const subjectPart = (field: (typeof SUBJECT_FIELDS)[number], value: JsonValue) => {
  const text = textPart(value);

  if (text !== null) {
    return text;
  }

  if (!isFlag(value)) {
    return null;
  }

  if (field === "enabled") {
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

const subjectParts = (fields: Readonly<JsonObject>) => {
  const parts: string[] = [];

  for (const field of SUBJECT_FIELDS) {
    const value = fields[field];
    const part = value === undefined ? null : subjectPart(field, value);

    if (part !== null) {
      parts.push(part);
    }
  }

  for (const [field, noun] of Object.entries(COUNTED_FIELDS)) {
    const value = fields[field];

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

  const nested = NESTED_SUBJECTS.flatMap((field) => {
    const inner = input[field];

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
