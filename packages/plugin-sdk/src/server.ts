/**
 * Server-side plugin API. A plugin's `src/server.ts` default-exports `definePluginServer(manifest,
 * (api) => { ... })`; the registry runs `setup` once and every registration goes live for
 * workspaces that turn the plugin on. `api.fieldTypes.bind` and `api.templates.bind` take only the
 * ids the manifest declares, and `ctx.settings` is typed by the manifest's settings schema.
 * Plugins never import `@repo/service` or `@repo/db`: every capability arrives through
 * `PluginContext`, the same services core routers use.
 */
import type { LanguageModel } from "ai";
import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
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
import type { RecordPage, WrittenRecord } from "@repo/contract/record/record-schema";

import type { FieldTypeServerBinding } from "./contributions/field-types";
import type { TemplateServerBinding } from "./contributions/templates";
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

interface SetCellsOptions {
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

/**
 * The record service, scoped to the caller's workspace and actor. Same code path as the API. A
 * create or update returns its record as stored, or its id alone when it couldn't read it back
 * (`WrittenRecord.readBack`); either way it was saved.
 */
export interface RecordsApi {
  create: (options: {
    object: string;
    values: Record<string, JsonValue>;
  }) => Promise<WrittenRecord>;
  get: (options: { object: string; recordId: string }) => Promise<RecordRow | null>;
  getMany: (options: { object: string; recordIds: string[] }) => Promise<RecordRow[]>;
  list: (options: ListRecordsOptions) => Promise<RecordPage>;
  /**
   * Writes overlay cells (status, value, provenance) for overlay attributes, all or none. A value
   * is checked against its field as it is now, however long ago this context read the field. A
   * cell refused for its field (a value it doesn't take, a field since deleted) rejects with a
   * BAD_REQUEST whose `data` parses as `attributeErrorData` (`@repo/contract/error-data`) and whose
   * message is written for people; every other rejection is a failure to retry or report. Cells of
   * a record that no longer exists aren't refused but dropped, and a cell a later write already
   * replaced is left as it is: `written` counts the cells stored.
   */
  setCells: (options: SetCellsOptions) => Promise<{ written: number }>;
  update: (options: {
    object: string;
    recordId: string;
    values: Record<string, JsonValue>;
  }) => Promise<WrittenRecord>;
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

/** What plugin code acts with, in one workspace; `TSettings` is the manifest's settings, parsed. */
export interface PluginContext<TSettings extends object = Readonly<Record<string, JsonValue>>> {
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
      /** The object the run works on (id or slug). */
      objectId?: string;
      title: string;
    }) => Promise<Run>;
  };
  secrets: {
    /** The workspace's stored secret, else the manifest's env fallback, else null. */
    get: (key: string) => Promise<string | null>;
  };
  /** The workspace's settings parsed with the manifest's schema (defaults applied; bad keys fall back). */
  settings: Readonly<TSettings>;
  signal: AbortSignal;
  web: {
    /**
     * SSRF-guarded page fetch (HTML, XHTML or plain text) → readable text. Null for other content
     * types, errors and timeouts.
     */
    fetchPage: (url: string, options?: { maxChars?: number }) => Promise<FetchedPage | null>;
  };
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
  | { kind: "run"; run: Run };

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

interface JobProgress {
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
  TSettings extends object = UntypedSettings,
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
    ctx: PluginContext<TSettings>;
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
    ctx: PluginContext<TSettings>;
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
  jobs: {
    register: <TInput extends z.ZodObject, TState extends z.ZodType<JsonValue>>(
      definition: JobDefinition<TInput, TState, SettingsOf<M>>,
    ) => void;
  };
  manifest: M;
  status: {
    /** Extra readiness beyond declared secrets/AI (e.g. "needs one provider key"). */
    check: (fn: (args: { ctx: PluginContext<SettingsOf<M>> }) => Promise<PluginReadiness>) => void;
  };
  templates: {
    /** The body of a template the manifest declares (each declared one exactly once). */
    bind: (id: LocalIdsOf<M, "templates">, binding: TemplateServerBinding) => void;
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
