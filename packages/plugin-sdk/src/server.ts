/**
 * Server-side plugin API. A plugin's `src/server.ts` default-exports `definePluginServer(manifest,
 * (api) => { ... })`; the runtime calls `setup` once at boot and every registration goes live for
 * workspaces that enable the plugin. Plugins never import `@repo/service` or `@repo/db`: every
 * capability arrives through `PluginContext`, the same services core routers use.
 */
import type { LanguageModel } from "ai";
import type { z } from "zod";

import type { Attribute, FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type {
  Actor,
  CellStatus,
  CellWrite,
  JsonObject,
  JsonValue,
  RecordRow,
} from "@repo/contract/crm/value-schema";
import type { CreateAttributeInput, CrmObject } from "@repo/contract/object/object-schema";
import type { ActionTargetKind, ObjectCapability, Run } from "@repo/contract/plugin/plugin-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";

import type { PluginManifest } from "./manifest";

export interface PluginWorkspace {
  id: string;
  name: string;
}

export interface ListRecordsOptions {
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
 * One cell write (see `setCells`): with a `value`, its provenance too (`null` stores none); without
 * one (marking a cell `queued`, `running` or `failed`), only its status, and no provenance.
 */
export type { CellWrite } from "@repo/contract/crm/value-schema";

export interface SetCellsOptions {
  /** At most 10,000 per call (more is refused, nothing written). */
  cells: CellWrite[];
  object: string;
  /**
   * Write each cell only if its stored status is one of these right now, checked and written
   * atomically (a conditional update): a cell another run already finished, or one with no stored
   * value (idle), is left as it is and never created. For status-only writes: every cell must omit
   * `value`, or the call is refused. E.g. releasing a run's cells without overwriting another
   * run's results: `{ onlyIfStatus: ["queued", "running"], cells: [{ …, status: "failed" }] }`.
   * It works while the data source is down: name cells by the record ids you marked them with
   * (any id of a record finds it while the source answers; while it doesn't, ids are matched as
   * given, as reads return them).
   */
  onlyIfStatus?: readonly CellStatus[];
}

/** The record service, scoped to the caller's workspace and actor. Same code path as the API. */
export interface RecordsApi {
  create: (options: { object: string; values: Record<string, JsonValue> }) => Promise<RecordRow>;
  get: (options: { object: string; recordId: string }) => Promise<RecordRow | null>;
  getMany: (options: { object: string; recordIds: string[] }) => Promise<RecordRow[]>;
  list: (options: ListRecordsOptions) => Promise<RecordPage>;
  /** Writes overlay cells (status, value, provenance) for overlay attributes. */
  setCells: (options: SetCellsOptions) => Promise<void>;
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
  createAttribute: (input: CreateAttributeInput) => Promise<Attribute>;
  /** Object id or slug. */
  get: (object: string) => Promise<ObjectSchema | null>;
  list: () => Promise<CrmObject[]>;
}

export interface FetchedPage {
  /** Plain text, whitespace-collapsed, truncated to `maxChars`. */
  text: string;
  title: string | null;
  url: string;
}

export interface PluginContext {
  actor: Actor;
  ai: {
    /** The workspace's model (BYO key or AI Gateway), or null when AI isn't configured. */
    model: () => Promise<LanguageModel | null>;
    /** The model id, for provenance. */
    modelId: () => Promise<string | null>;
  };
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
  runs: {
    /** Queues a job registered by this plugin; the run engine drives it in the background. */
    start: (options: {
      input: JsonObject;
      jobId: string;
      /**
       * Makes the start idempotent: when this plugin already started a run with this key in the
       * workspace, that run is returned and nothing new starts. An event handler passes its
       * event's `eventId`, so a redelivered event starts nothing twice. At most 200 characters.
       */
      key?: string;
      objectId?: string;
      title: string;
    }) => Promise<Run>;
  };
  secrets: {
    /** The workspace's stored secret, else the manifest's env fallback, else null. */
    get: (key: string) => Promise<string | null>;
  };
  /** The workspace's settings for this plugin, defaults applied. Parse with your own schema. */
  settings: Readonly<Record<string, JsonValue>>;
  signal: AbortSignal;
  web: {
    /** SSRF-guarded HTML fetch → readable text. Null on non-HTML, errors and timeouts. */
    fetchPage: (url: string, options?: { maxChars?: number }) => Promise<FetchedPage | null>;
  };
  workspace: PluginWorkspace;
}

export interface FieldTypeDefinition<
  TConfig extends z.ZodType<JsonObject> = z.ZodType<JsonObject>,
> {
  /**
   * Action (registered by this plugin) that computes one cell; the grid calls it with
   * `{ object, recordIds: [id], attributeId }` when the user runs a cell.
   */
  cellAction?: string;
  /** Validates `attribute.config.plugin` on create/update. */
  config: TConfig;
  description: string;
  filterVariant: FilterVariant;
  icon: string;
  label: string;
  /** Local id; the full type id is `<pluginId>/<type>`. */
  type: string;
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
  | { kind: "run"; run: Run };

/** What an object lets records do: be created, edited, deleted (`canInsert`/`canUpdate`/`canDelete`). */
export type { ObjectCapability } from "@repo/contract/plugin/plugin-schema";

export interface ActionDefinition<TInput extends z.ZodObject = z.ZodObject> {
  /** Copilot and MCP can call it (default true). */
  agent?: boolean;
  /** For `attribute` targets: which attribute types it applies to (full ids; empty = any). */
  attributeTypes?: string[];
  description: string;
  /** Writes or deletes customer data in a way that deserves a confirmation step. */
  destructive?: boolean;
  execute: (args: {
    ctx: PluginContext;
    input: z.output<TInput>;
    target: ResolvedTarget;
  }) => Promise<ActionOutcome>;
  icon: string;
  id: string;
  input: TInput;
  /**
   * Changes nothing — no record, setting or external writes (e.g. a web search). Agents may call
   * read-only actions without asking the user first. Default false.
   */
  readOnly?: boolean;
  /**
   * Capabilities the target object must have (canInsert/canUpdate/canDelete). Actions are not
   * listed for an object without them and are refused before execute.
   */
  requires?: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

export interface JobProgress {
  done: number;
  label?: string | null;
  total?: number | null;
}

export interface JobStepResult<TState extends JsonValue> {
  done: boolean;
  /**
   * When set, the run ends failed with this user-safe message; state and progress are stored;
   * no retry; `done` is ignored. For a failure the job has recognized as final (e.g. every search
   * provider failed); throw instead for one a retry may fix.
   */
  failure?: string;
  progress?: JobProgress;
  /** Stored on the run when `done`. */
  result?: JsonValue;
  state: TState;
}

export interface RunHandle {
  id: string;
  /** True once someone asked to cancel; stop at the next safe point. */
  isCancelled: () => Promise<boolean>;
  log: (level: "info" | "warn" | "error", message: string) => Promise<void>;
}

export interface JobDefinition<
  TInput extends z.ZodObject = z.ZodObject,
  TState extends z.ZodType<JsonValue> = z.ZodType<JsonValue>,
> {
  id: string;
  input: TInput;
  /**
   * Called once when the engine ends this run without a step that settled it: the starter lost
   * access, the plugin was turned off, retries ran out (or the failure was permanent), a cancel
   * came while a step was failing, or a run cancelled before it started had its clean-up step
   * throw. Release anything the run holds; best effort, never retried.
   *
   * `outcome` is `cancelled` (with `error: null`) when a cancel ended the run, else `failed` with
   * the run's error. `lastStepFailed` is true when the run ended right after a step that threw,
   * including when that step's retry was refused (the plugin was turned off, the starter lost
   * access): that step may have started work its saved state doesn't show. It is false only when
   * no step has thrown since the last one that returned.
   *
   * `state` is the last one saved, so it can be a step behind; and other runs may hold some of the
   * same items by now (a newer run over the same cells): release only what is still this run's,
   * e.g. with `records.setCells({ onlyIfStatus })`.
   */
  onAbandon?: (args: {
    ctx: PluginContext;
    error: string | null;
    input: z.output<TInput>;
    lastStepFailed: boolean;
    outcome: "failed" | "cancelled";
    state: z.output<TState> | null;
  }) => Promise<void>;
  /** Resumable cursor between steps, persisted on the run. */
  state: TState;
  /**
   * One bounded unit of work (aim for < 20 s). Called with `state: null` first, then with each
   * returned state until `done`. Must be idempotent: a step interrupted by a crash re-runs.
   */
  step: (args: {
    ctx: PluginContext;
    input: z.output<TInput>;
    run: RunHandle;
    state: z.output<TState> | null;
  }) => Promise<JobStepResult<z.output<TState>>>;
}

/**
 * What a record event carries besides its record: `eventId` identifies the write's activity on
 * that record (its timeline event), the same on every delivery of it, so a handler can do its
 * work once however often it hears it (e.g. `ctx.runs.start({ key: eventId })`).
 */
interface RecordEventBase {
  eventId: string;
  object: CrmObject;
  recordId: string;
}

export interface PluginEventMap {
  "attribute.created": { attribute: Attribute; object: CrmObject };
  "record.created": RecordEventBase;
  "record.deleted": RecordEventBase;
  /**
   * `attributeIds`: the fields the write changed on the record (excluded: a value a later edit
   * replaced first, and a field set to the value it already had).
   */
  "record.updated": RecordEventBase & { attributeIds: string[] };
}

export type PluginEventName = keyof PluginEventMap;

export interface MethodDefinition<
  TInput extends z.ZodType<JsonValue> = z.ZodType<JsonValue>,
  TOutput extends z.ZodType<JsonValue> = z.ZodType<JsonValue>,
> {
  handler: (args: { ctx: PluginContext; input: z.output<TInput> }) => Promise<z.input<TOutput>>;
  id: string;
  input: TInput;
  output: TOutput;
}

export interface PluginReadiness {
  message?: string;
  ready: boolean;
}

export interface PluginServerApi {
  actions: {
    register: <TInput extends z.ZodObject>(definition: ActionDefinition<TInput>) => void;
  };
  events: {
    /**
     * Announcements once a write's activity is recorded (usually right after it; when recording
     * it was delayed, once the workspace is next used); errors are logged, not raised. Record
     * events (`record.*`) are delivered **at least once**, one per record: a process that stops
     * before every handler settled delivers it again later, so a handler may hear one twice (the
     * same `eventId`) and must do its work once (`ctx.runs.start({ key: event.eventId })`).
     * `attribute.created` is announced right after the field is created, at most once (a process
     * that stops at that moment doesn't deliver it). Writes may be announced in another order
     * than they were made; a write recorded after a later delete or re-create of its record isn't
     * announced, and one delivered again may arrive after its record changed since: read the
     * record for its current state.
     */
    on: <TEvent extends PluginEventName>(
      event: TEvent,
      handler: (args: { ctx: PluginContext; event: PluginEventMap[TEvent] }) => Promise<void>,
    ) => void;
  };
  fieldTypes: {
    register: <TConfig extends z.ZodType<JsonObject>>(
      definition: FieldTypeDefinition<TConfig>,
    ) => void;
  };
  instructions: {
    /** Text appended to the built-in copilot's instructions for workspaces with the plugin on. */
    contribute: (fn: (args: { ctx: PluginContext }) => Promise<string | null>) => void;
  };
  jobs: {
    register: <TInput extends z.ZodObject, TState extends z.ZodType<JsonValue>>(
      definition: JobDefinition<TInput, TState>,
    ) => void;
  };
  manifest: PluginManifest;
  methods: {
    /** Plugin-private RPC for the plugin's own UI, reached through `plugins.call`. */
    register: <TInput extends z.ZodType<JsonValue>, TOutput extends z.ZodType<JsonValue>>(
      definition: MethodDefinition<TInput, TOutput>,
    ) => void;
  };
  status: {
    /** Extra readiness beyond declared secrets/AI (e.g. "needs one provider key"). */
    check: (fn: (args: { ctx: PluginContext }) => Promise<PluginReadiness>) => void;
  };
}

export interface PluginServerDefinition {
  manifest: PluginManifest;
  setup: (api: PluginServerApi) => void;
}

export const definePluginServer = (
  manifest: PluginManifest,
  setup: (api: PluginServerApi) => void,
): PluginServerDefinition => ({ manifest, setup });
