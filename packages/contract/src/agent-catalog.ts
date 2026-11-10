// Client-safe: the web app reads it too (approval cards, call labels, invalidations, the docs).
// Public procedures (`callers: "anyone"`) are neither tools nor excluded: they act in no workspace.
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
import type { ProcedurePath } from "./procedure-path";
import { procedureNameOf } from "./procedure-path";
import { pluralize, truncate } from "./text";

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

const isFreeForm = (schema: z.ZodType) => {
  const inner = unwrapped(schema);
  return inner instanceof z.ZodRecord && inner.valueType === jsonValueSchema;
};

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

/** Without `workspaceInput`: an agent's call acts in its credential's workspace. */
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
  byName: ReadonlyMap<string, AgentToolInfo>;
  byProcedure: ReadonlyMap<string, AgentToolInfo>;
  excluded: readonly ExcludedOperation[];
  tools: readonly AgentToolInfo[];
}

const buildCatalog = (): Catalog => {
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
  };
};

let built: Catalog | null = null;

const catalog = () => {
  built ??= buildCatalog();
  return built;
};

export const agentCatalog = (): readonly AgentToolInfo[] => catalog().tools;

export const excludedOperations = (): readonly ExcludedOperation[] => catalog().excluded;

export const agentToolNamed = (name: string): AgentToolInfo | undefined =>
  catalog().byName.get(name);

/** By its procedure's dotted name (`records.list`), as approvals and frames store it. */
export const agentToolAt = (procedure: string): AgentToolInfo | undefined =>
  catalog().byProcedure.get(procedure);

export const procedureAt = (path: ProcedurePath): AnyProcedureContract => {
  const procedure = getRouterContract(contract, path);
  if (!(procedure instanceof ProcedureContract)) {
    throw new TypeError(`No procedure at ${procedureNameOf(path)}.`);
  }
  return procedure;
};

export const invalidationsOf = (path: readonly string[]): readonly ReadTarget[] => {
  const declared = accessAt(path);
  return declared?.kind === "write" ? declared.invalidates : [];
};

export const leavesWorkspace = (path: readonly string[]): boolean => {
  const declared = accessAt(path);
  return declared?.kind === "write" && declared.leavesWorkspace === true;
};

/** Read and write need no note: every member's role reaches them. */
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
  updates: "record",
  views: "view",
};

const NESTED_SUBJECTS = ["target", "manifest"] as const;

const MAX_SUBJECT_PART = 80;

const textSchema = z.string().trim().min(1);
const flagSchema = z.boolean();
const listSchema = z.array(jsonValueSchema);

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

export const callTitle = (tool: Pick<AgentToolInfo, "summary">, input: JsonValue | undefined) => {
  const subject = callSubject(input);
  return subject ? `${tool.summary}: ${subject}` : tool.summary;
};

export const WRITE_ONLY_MASK = "••••••";

export const maskWriteOnly = (
  tool: Pick<AgentToolInfo, "writeOnly">,
  input: JsonValue | undefined,
): JsonValue | undefined => {
  const mask = (value: JsonValue, path: string): JsonValue => {
    if (tool.writeOnly.includes(path)) {
      return WRITE_ONLY_MASK;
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
