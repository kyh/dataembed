import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { Actor, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { Job, PluginJobKind } from "@repo/contract/job/job-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionTargetKind, ObjectCapability } from "@repo/contract/plugin/plugin-schema";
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
  kind: PluginJobKind;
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
   * budget. Refused while AI is off, for work no person started, and from inside another job.
   */
  startJob: (request: JobRequest) => Promise<Job>;
}

/** Plugin code's only capabilities, in one workspace: the same services core routers use. */
export interface PluginContext<TSettings extends object = Readonly<Record<string, JsonValue>>> {
  actor: Actor;
  agent: AgentApi;
  kv: {
    delete: (key: string) => Promise<void>;
    get: (key: string) => Promise<JsonValue | null>;
    set: (key: string, value: JsonValue) => Promise<void>;
  };
  log: {
    error: (message: string) => void;
    info: (message: string) => void;
    warn: (message: string) => void;
  };
  objects: ObjectsApi;
  pluginId: string;
  records: RecordsApi;
  secrets: {
    /** The workspace's stored secret, else the manifest's env fallback, else null. */
    get: (key: string) => Promise<string | null>;
  };
  /** The workspace's settings parsed with the manifest's schema (defaults applied; bad keys fall back). */
  settings: Readonly<TSettings>;
  signal: AbortSignal;
  workspace: PluginWorkspace;
}

export interface ResolvedTarget {
  attribute: Attribute | null;
  /** All attributes of `object` (empty for workspace actions). */
  attributes: Attribute[];
  object: CrmObject | null;
  recordIds: string[];
}

export type ActionOutcome =
  | { data?: JsonValue; kind: "result"; message?: string }
  | { job: Job; kind: "job"; message?: string };

type UntypedSettings = Readonly<Record<string, JsonValue>>;

export interface ActionDefinition<
  TInput extends z.ZodObject = z.ZodObject,
  TSettings extends object = UntypedSettings,
> {
  /** Copilot and MCP can call it (default true). */
  agent?: boolean;
  /** For `attribute` targets: which attribute types it applies to (full ids; empty = any). */
  attributeTypes?: string[];
  description: string;
  /** Writes or deletes customer data in a way that deserves a confirmation step. */
  destructive?: boolean;
  execute: (args: {
    ctx: PluginContext<TSettings>;
    input: z.output<TInput>;
    target: ResolvedTarget;
  }) => Promise<ActionOutcome>;
  icon: string;
  id: string;
  input: TInput;
  /** Without these the action isn't listed for the object and is refused before `execute`. */
  requires?: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

interface RecordEventBase {
  /** The write's activity entry on the record, or a fresh id when none was logged (an import's). */
  eventId: string;
  object: CrmObject;
  recordId: string;
}

export interface PluginEventMap {
  "record.created": RecordEventBase;
  "record.deleted": RecordEventBase;
  /** `attributeIds`: the fields the write changed on the record (not one set to its own value). */
  "record.updated": RecordEventBase & { attributeIds: string[] };
}

export type PluginEventName = keyof PluginEventMap;

export interface PluginReadiness {
  message?: string;
  ready: boolean;
}

export interface PluginServerApi<M extends PluginManifest = PluginManifest> {
  actions: {
    register: <TInput extends z.ZodObject>(
      definition: ActionDefinition<TInput, SettingsOf<M>>,
    ) => void;
  };
  events: {
    /**
     * After a write's response, one per record, **at most once**, maybe out of order and after the
     * record changed again: read the record for its current state. Handler errors are logged.
     */
    on: <TEvent extends PluginEventName>(
      event: TEvent,
      handler: (args: {
        ctx: PluginContext<SettingsOf<M>>;
        event: PluginEventMap[TEvent];
      }) => Promise<void>,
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
  status: {
    /** Extra readiness beyond declared secrets/AI (e.g. "needs one provider key"). */
    check: (fn: (args: { ctx: PluginContext<SettingsOf<M>> }) => Promise<PluginReadiness>) => void;
  };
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
