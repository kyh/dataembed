import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";
import type { Job, JobKind } from "@repo/contract/job/job-schema";
import type { CrmObject, ObjectCapability } from "@repo/contract/object/object-schema";
import type { ActionTargetKind } from "@repo/contract/plugin/plugin-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";

import type { SampleServerBinding } from "./contributions/samples";
import type { LocalIdsOf, PluginManifest, SettingsOf } from "./manifest";

interface ListRecordsOptions {
  filter?: FilterGroup;
  limit?: number;
  /** Object id or slug. */
  object: string;
}

/** The API's record service, scoped to the caller's workspace. */
interface RecordsApi {
  list: (options: ListRecordsOptions) => Promise<RecordPage>;
}

interface ObjectSchema {
  attributes: Attribute[];
  object: CrmObject;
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
   * budget. Refused while AI is off, from inside another job, and from instructions: only an
   * action starts one.
   * Answers the job as it started: running, or cancelled when a cancel came first.
   */
  startJob: (request: JobRequest) => Promise<Job>;
}

/** Plugin code's only capabilities, in one workspace: the same services core routers use. */
export interface PluginContext<TSettings extends object = Readonly<Record<string, JsonValue>>> {
  agent: AgentApi;
  records: RecordsApi;
  /** The workspace's settings parsed with the manifest's schema (defaults applied; bad keys fall back). */
  settings: Readonly<TSettings>;
  signal: AbortSignal;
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
      /** Of `object`. */
      attribute: Attribute;
      kind: "attribute";
    });

type ResolvedTargetOf<K extends ActionTargetKind> = Extract<ResolvedTarget, { kind: K }>;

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
interface ActionDefinition<
  TInput extends z.ZodObject = z.ZodObject,
  TSettings extends object = UntypedSettings,
  K extends ActionTargetKind = ActionTargetKind,
> {
  description: string;
  execute: (args: {
    ctx: PluginContext<TSettings>;
    input: z.output<TInput>;
    target: ResolvedTargetOf<K>;
  }) => Promise<ActionOutcome>;
  icon: IconName;
  input: TInput;
  /** Checked before listing or `execute` (an `attribute` action's `update`: on its field too). */
  requires?: readonly ObjectCapability[];
  target: K;
  title: string;
}

/** One per target kind, so `target` narrows what `execute` is given. */
type PluginAction<TInput extends z.ZodObject, TSettings extends object> = {
  [K in ActionTargetKind]: ActionDefinition<TInput, TSettings, K>;
}[ActionTargetKind];

type Instructions<TSettings extends object> = (args: {
  ctx: PluginContext<TSettings>;
}) => Promise<string | null>;

type SampleBindings<M> = [LocalIdsOf<M, "samples">] extends [never]
  ? { readonly samples?: never }
  : { readonly samples: { readonly [I in LocalIdsOf<M, "samples">]: SampleServerBinding } };

/** Every declared sample bound, and only those; an action's key is its id. */
type PluginServerParts<
  M extends PluginManifest,
  A extends Record<string, z.ZodObject>,
> = SampleBindings<M> & {
  readonly actions?: { readonly [Id in keyof A]: PluginAction<A[Id], SettingsOf<M>> };
  /** Text appended to every agent's instructions for workspaces with the plugin on. */
  readonly instructions?: Instructions<SettingsOf<M>>;
};

/** The erased form the registry reads. */
export interface PluginServerDefinition {
  readonly actions?: Readonly<Record<string, ActionDefinition>>;
  readonly instructions?: Instructions<UntypedSettings>;
  readonly manifest: PluginManifest;
  readonly samples?: Readonly<Record<string, SampleServerBinding>>;
}

export const definePluginServer = <
  const M extends PluginManifest,
  A extends Record<string, z.ZodObject> = Record<never, never>,
>(
  manifest: M,
  parts: PluginServerParts<M, A>,
) => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- the one erasure: the registry parses each action's input with its own schema, checks its target's kind before execute, and builds contexts whose settings were parsed with the manifest's
  ...(parts as Omit<PluginServerDefinition, "manifest">),
  manifest,
});
