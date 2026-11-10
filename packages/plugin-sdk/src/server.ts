import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { Actor, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { Job, JobKind } from "@repo/contract/job/job-schema";
import type { CrmObject, ObjectCapability } from "@repo/contract/object/object-schema";
import type { ActionTargetKind } from "@repo/contract/plugin/plugin-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";

import type { FieldTypeServerBinding } from "./contributions/field-types";
import type { SampleServerBinding } from "./contributions/samples";
import type { LocalIdsOf, PluginManifest, SettingsOf } from "./manifest";

interface PluginWorkspace {
  id: string;
}

interface ListRecordsOptions {
  attributeIds?: string[];
  cursor?: string;
  filter?: FilterGroup;
  limit?: number;
  /** Object id or slug. */
  object: string;
  search?: string;
  sorts?: SortItem[];
}

/** The API's record service, scoped to the caller's workspace and actor; writes return the record as stored. */
export interface RecordsApi {
  create: (options: { object: string; values: Record<string, JsonValue> }) => Promise<RecordRow>;
  get: (options: { object: string; recordId: string }) => Promise<RecordRow | null>;
  getMany: (options: { object: string; recordIds: string[] }) => Promise<RecordRow[]>;
  list: (options: ListRecordsOptions) => Promise<RecordPage>;
  update: (options: {
    object: string;
    recordId: string;
    values: Record<string, JsonValue>;
  }) => Promise<RecordRow>;
}

export interface ObjectSchema {
  attributes: Attribute[];
  object: CrmObject;
}

export interface ObjectsApi {
  /** Object id or slug. */
  get: (object: string) => Promise<ObjectSchema | null>;
  list: () => Promise<CrmObject[]>;
}

/** A job a plugin asks our agent to do, unattended, for the person who ran its action. */
export interface JobRequest {
  kind: JobKind;
  /** The object it works on (id or slug): that object's records page lists it. */
  objectId?: string;
  /** Everything it is asked to do, as its first message: nobody answers its questions. */
  task: string;
  title: string;
  /** How many records it works through: what its progress counts to, and its budget's measure. */
  total?: number;
}

export interface AgentApi {
  /**
   * Starts a job as the person whose call runs this code, with that call's rights; the host sets its
   * budget. Refused while AI is off, for work no person started, from inside another job, and
   * from instructions: only an action starts one.
   * Answers the job as it started: running, or cancelled when a cancel came first.
   */
  startJob: (request: JobRequest) => Promise<Job>;
}

/** Plugin code's only capabilities, in one workspace: the same services core routers use. */
export interface PluginContext<TSettings extends object = Readonly<Record<string, JsonValue>>> {
  actor: Actor;
  agent: AgentApi;
  log: {
    error: (message: string) => void;
    info: (message: string) => void;
    warn: (message: string) => void;
  };
  objects: ObjectsApi;
  pluginId: string;
  records: RecordsApi;
  /** The workspace's settings parsed with the manifest's schema (defaults applied; bad keys fall back). */
  settings: Readonly<TSettings>;
  signal: AbortSignal;
  workspace: PluginWorkspace;
}

/** What the host resolved and checked before `execute`: exactly the action's target kind. */
export type ResolvedTarget =
  | { kind: "workspace" }
  | (ObjectSchema & { kind: "object" })
  | (ObjectSchema & {
      kind: "records";
      /** Canonical, distinct, 1 to 500, each found. */
      recordIds: readonly [string, ...string[]];
    })
  | (ObjectSchema & {
      /** Of `object`, of a type in `attributeTypes`. */
      attribute: Attribute;
      kind: "attribute";
    });

export type ResolvedTargetOf<K extends ActionTargetKind> = Extract<ResolvedTarget, { kind: K }>;

export type ActionOutcome =
  | { data?: JsonValue; kind: "result"; message?: string }
  | { job: Job; kind: "job"; message?: string };

type UntypedSettings = Readonly<Record<string, JsonValue>>;

/**
 * The caller asked for something the action can't do, worded for them: a 400, not logged. Anything
 * else `execute` throws is a failure, logged and answered as a 500.
 */
export class ActionRefusalError extends Error {
  override name = "ActionRefusalError";
}

/** `execute` refuses what its caller asked wrong with `ActionRefusalError`. */
export interface ActionDefinition<
  TInput extends z.ZodObject = z.ZodObject,
  TSettings extends object = UntypedSettings,
  K extends ActionTargetKind = ActionTargetKind,
> {
  /** Copilot and MCP can call it (default true). */
  agent?: boolean;
  /**
   * Full field type ids (empty = any): for an attribute action, its attribute's type; for an object
   * or records action, a type the object must have a field of.
   */
  attributeTypes?: string[];
  description: string;
  execute: (args: {
    ctx: PluginContext<TSettings>;
    input: z.output<TInput>;
    target: ResolvedTargetOf<K>;
  }) => Promise<ActionOutcome>;
  icon: string;
  id: string;
  input: TInput;
  /** Without these the action isn't listed for the object and is refused before `execute`. */
  requires?: readonly ObjectCapability[];
  target: K;
  title: string;
}

export interface PluginServerApi<M extends PluginManifest = PluginManifest> {
  actions: {
    register: <TInput extends z.ZodObject, K extends ActionTargetKind>(
      definition: ActionDefinition<TInput, SettingsOf<M>, K>,
    ) => void;
  };
  fieldTypes: {
    /** Each declared field type exactly once. */
    bind: (id: LocalIdsOf<M, "fieldTypes">, binding: FieldTypeServerBinding) => void;
  };
  instructions: {
    /** Text appended to the built-in copilot's instructions for workspaces with the plugin on. */
    contribute: (
      fn: (args: { ctx: PluginContext<SettingsOf<M>> }) => Promise<string | null>,
    ) => void;
  };
  manifest: M;
  samples: {
    /** Each declared sample exactly once. */
    bind: (id: LocalIdsOf<M, "samples">, binding: SampleServerBinding) => void;
  };
}

export interface PluginServerDefinition {
  readonly manifest: PluginManifest;
  readonly setup: (api: PluginServerApi) => void;
}

export const definePluginServer = <const M extends PluginManifest>(
  manifest: M,
  setup: (api: PluginServerApi<M>) => void,
): PluginServerDefinition => ({
  manifest,
  // SAFETY: the one erasure. The registry builds contexts whose settings were parsed with M's
  // schema and calls bind only with ids it checked against M's declarations.
  setup: (api) => setup(api as PluginServerApi<M>),
});
