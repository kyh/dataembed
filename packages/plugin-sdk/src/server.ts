/**
 * Server-side plugin API. A plugin's `src/server.ts` default-exports `definePluginServer(manifest,
 * (api) => { ... })`; the registry runs `setup` once and every registration goes live for
 * workspaces that turn the plugin on. `api.fieldTypes.bind` and `api.samples.bind` take only the
 * ids the manifest declares, and `ctx.settings` is typed by the manifest's settings schema.
 * Plugins never import `@repo/service` or `@repo/db`: every capability arrives through
 * `PluginContext`, the same services core routers use.
 */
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

/**
 * The record service, scoped to the caller's workspace and actor. Same code path as the API. A
 * create or update returns its record as stored.
 */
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
   * Starts a job (`JobRequest`) for the person whose call runs this code, with that call's rights,
   * and answers it as started; its budget is the host's to set. Refused while AI is off here, for
   * work no person started, and from inside another job.
   */
  startJob: (request: JobRequest) => Promise<Job>;
}

/** What plugin code acts with, in one workspace; `TSettings` is the manifest's settings, parsed. */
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

/** What an action did: a result now, or a job it started that works on after the call. */
export type ActionOutcome =
  | { data?: JsonValue; kind: "result"; message?: string }
  | { job: Job; kind: "job"; message?: string };

/** The settings of a plugin whose manifest the definition doesn't know: as stored, untyped. */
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
  /**
   * Capabilities the target object must have (canInsert/canUpdate/canDelete). Actions are not
   * listed for an object without them and are refused before execute.
   */
  requires?: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

/**
 * What a record event carries besides its record: `eventId` is the write's activity entry on that
 * record (its timeline event), or a fresh id when it has none (an import logs its batch, not each
 * record) or the entry couldn't be logged.
 */
interface RecordEventBase {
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
     * Announcements after a write's response, one per record; errors are logged, not raised.
     * Each is delivered **at most once**: a process that stops at that moment doesn't deliver it.
     * Writes may be announced in another order than they were made, and an event may arrive after
     * its record changed since: read the record for its current state.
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
    /** The server half of a field type the manifest declares (each declared one exactly once). */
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
    /** The body of a sample the manifest declares (each declared one exactly once). */
    bind: (id: LocalIdsOf<M, "samples">, binding: SampleServerBinding) => void;
  };
}

/** Erased form the registry stores. */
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
