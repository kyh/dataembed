/*
 * What each write does to the reads the app has cached: one table, from every write procedure of
 * the contract to its effects, applied in one place. The query client's MutationCache
 * (`query-client.ts`) applies a mutation's effects when it settles, found by the mutation key oRPC
 * gives it (`[["records", "update"], { type: "mutation" }]`), without holding up the mutation's
 * promise; an agent's finished calls apply theirs by the tool's procedure (`agent-calls.ts`,
 * which the copilot reaches through the host's `applyAgentCalls`). A mutation hook declares only
 * what is its own: where to go after it, what it says, what its rows look like meanwhile, and the
 * reads it waits for (`readsRefreshed`).
 *
 * Every key is oRPC's partial-match `.key()`: a family (`orpc.records.list.key()`), or the reads
 * of one entity (`orpc.dataSources.get.key({ input: { dataSource } })`). Nothing refreshes
 * everything.
 */
import type { InferClientInputs, InferClientOutputs } from "@orpc/client";
import { ORPCError } from "@orpc/client";
import { hashKey, matchQuery } from "@tanstack/react-query";
import type { Mutation, Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import type { ContractClient } from "@repo/contract";
import { inputSchemaOf, procedureAt } from "@repo/contract/agent-catalog";
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import type { View } from "@repo/contract/crm/view-schema";
import { isOlderTurn } from "@repo/contract/crm/view-schema";
import { listChangedData } from "@repo/contract/error-data";
import type { Layout } from "@repo/contract/layout/layout-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { LayoutSurface } from "@repo/contract/plugin/slots";
import { isOutcomeUnknown } from "@/lib/show-error";

import { orpc } from "./client";

type Inputs = InferClientInputs<ContractClient>;
type Outputs = InferClientOutputs<ContractClient>;

/** A procedure of the contract, as `namespace.procedure`: `"records.update"`. */
export type ProcedureKey = {
  [Namespace in keyof Inputs & string]: `${Namespace}.${keyof Inputs[Namespace] & string}`;
}[keyof Inputs & string];

type InputOf<Key extends ProcedureKey> =
  Key extends `${infer Namespace extends keyof Inputs & string}.${infer Name}`
    ? Name extends keyof Inputs[Namespace]
      ? Inputs[Namespace][Name]
      : never
    : never;

type OutputOf<Key extends ProcedureKey> =
  Key extends `${infer Namespace extends keyof Outputs & string}.${infer Name}`
    ? Name extends keyof Outputs[Namespace]
      ? Outputs[Namespace][Name]
      : never
    : never;

/**
 * The procedures that change nothing (their access declares `kind: "read"`): they have no
 * effects. Every other procedure must have an entry in `MUTATION_EFFECTS`, and the test holds
 * this list to the contract's access meta.
 */
export const READ_PROCEDURES = [
  "agent.listThreads",
  "agent.token",
  "ai.getSettings",
  "ai.testSettings",
  "apiKeys.list",
  "connectedApps.list",
  "dataSources.get",
  "dataSources.introspect",
  "dataSources.list",
  "dataSources.testConnection",
  "layouts.get",
  "layouts.history",
  "objects.get",
  "objects.list",
  "plugins.get",
  "plugins.list",
  "plugins.listActions",
  "records.activity",
  "records.events",
  "records.get",
  "records.list",
  "records.related",
  "records.search",
  "runs.get",
  "runs.list",
  "workspace.describe",
  "workspace.get",
  "workspace.invitation",
  "workspace.invitations",
  "workspace.list",
  "workspace.members",
] as const satisfies readonly ProcedureKey[];

/** A procedure that may change something: it has its effects in `MUTATION_EFFECTS`. */
export type WriteProcedure = Exclude<ProcedureKey, (typeof READ_PROCEDURES)[number]>;

/**
 * A read family to refresh: refetched where a page shows it (`.key()`), or only marked stale, to
 * be read again when a page next needs it (`{ stale: key }`).
 */
export type Refresh = QueryKey | { stale: QueryKey };

/**
 * What a finished write's effects are worked out from: its input, and its answer when there is
 * one (a copilot's tool call, a refused write and one whose outcome is unknown have none).
 */
interface Call<TInput, TOutput> {
  input: TInput;
  output: TOutput | undefined;
}

/** A write's effects, given what it takes (`TInput`) and answers (`TOutput`). */
interface Effects<TInput, TOutput> {
  /** The reads the write may have changed. */
  invalidate: (call: Call<TInput, TOutput>) => readonly Refresh[];
  /** Takes the person out of the workspace: the page then opens the app's entry. */
  leavesWorkspace?: true;
  /**
   * The reads to refresh when the write was refused because what the caller read changed under
   * it (`isRefusal`): the page then stops offering what fails.
   */
  refused?: (call: Call<TInput, TOutput>) => readonly Refresh[];
  /**
   * Reads of what the write ended (a deleted entity's, a cached "not found" of what it made):
   * any request for them is cancelled, a read no page shows is removed, and one a page still
   * shows (it is leaving) is marked stale without being refetched. The families refreshed with
   * them leave them out. (After the copilot's call the page stays: it reads them again.)
   */
  retire?: (call: Call<TInput, TOutput>) => readonly QueryKey[];
  /**
   * Writes the answer into cached reads instead of refetching them. Without an answer, `reads`
   * are refreshed instead.
   */
  update?: {
    reads: readonly Refresh[];
    write: (queryClient: QueryClient, call: { input: TInput; output: TOutput }) => void;
  };
}

/** The effects of the write procedure at `Key`. */
export type MutationEffects<Key extends WriteProcedure> = Effects<InputOf<Key>, OutputOf<Key>>;

/** Every read that shows records, or what was done to them. */
const RECORD_READS: readonly Refresh[] = [
  orpc.records.list.key(),
  orpc.records.get.key(),
  orpc.records.related.key(),
  orpc.records.events.key(),
  orpc.records.search.key(),
  orpc.records.activity.key(),
];

/**
 * An object's schema: its definition, and every read that shows its records by it. `lists:
 * "stale"` only marks record lists stale: after a field is deleted, an open grid may still filter
 * or sort by it until the refetched schema drops it from the grid's query, and its list,
 * refetched before that, would be refused. Record pages' layouts follow the fields too: which
 * sections apply (`when`) and the fields their options name.
 */
const schemaReads = (lists: "refetch" | "stale" = "refetch"): readonly Refresh[] => [
  orpc.objects.get.key(),
  orpc.objects.list.key(),
  lists === "stale" ? { stale: orpc.records.list.key() } : orpc.records.list.key(),
  orpc.records.get.key(),
  orpc.records.related.key(),
  orpc.layouts.get.key({ input: { surface: "record" } }),
];

/** The connected databases, and the objects made from them. */
const DATA_SOURCE_READS: readonly Refresh[] = [
  orpc.dataSources.list.key(),
  orpc.dataSources.get.key(),
  orpc.dataSources.introspect.key(),
  ...schemaReads(),
];

/** Plugins as the catalog, a plugin's page and the grids' actions show them. */
const PLUGIN_READS: readonly Refresh[] = [
  orpc.plugins.list.key(),
  orpc.plugins.get.key(),
  orpc.plugins.listActions.key(),
];

/**
 * The team as its pages show it, and the viewer's role in it: after a refusal of the viewer's
 * standing (they were demoted or removed meanwhile), so the page stops offering what they can't
 * do. A read they lost (the admin-only invitations) fails quietly, behind the page that stops
 * showing it.
 */
const TEAM_READS: readonly Refresh[] = [
  orpc.workspace.get.key(),
  orpc.workspace.members.key(),
  orpc.workspace.invitations.key(),
  orpc.workspace.list.key(),
];

/** A record's own reads: the record, what points at it, its timeline. */
const readsOfRecord = (object: string, recordId: string): readonly QueryKey[] => [
  orpc.records.get.key({ input: { object, recordId } }),
  orpc.records.related.key({ input: { object, recordId } }),
  orpc.records.events.key({ input: { object, recordId } }),
];

/**
 * An object's cached schema with `view` in place of the view it saved. Saves that overlap can be
 * answered out of their order: the older answer, coming last, doesn't put its value back.
 */
const withView = (data: ObjectWithSchema, view: View): ObjectWithSchema =>
  data.views.some(
    (candidate) => candidate.id === view.id && !isOlderTurn(view.saveTurn, candidate.saveTurn),
  )
    ? {
        ...data,
        views: data.views.map((candidate) => (candidate.id === view.id ? view : candidate)),
      }
    : data;

/** A layout change: that surface's layouts and history; the same after a refusal (it changed meanwhile). */
const layoutReads = (surface: LayoutSurface): readonly Refresh[] => [
  orpc.layouts.get.key({ input: { surface } }),
  orpc.layouts.history.key({ input: { surface } }),
];

/**
 * A layout write answers the target's fresh layout: it goes into the read of that target (the
 * page keys record layouts by the object's slug, which the answer names), and only the history
 * is read again. Without an answer (a copilot call) the layouts are refreshed instead.
 */
const layoutWrite: Effects<{ surface: LayoutSurface }, { layout: Layout }> = {
  invalidate: ({ input }) => [orpc.layouts.history.key({ input: { surface: input.surface } })],
  refused: ({ input }) => layoutReads(input.surface),
  update: {
    reads: [orpc.layouts.get.key()],
    write: (queryClient, { output }) => {
      const { object, surface } = output.layout;
      queryClient.setQueriesData(
        {
          queryKey: orpc.layouts.get.key({
            input: object === null ? { surface } : { object: object.slug, surface },
          }),
        },
        () => output,
      );
    },
  },
};

/** A record write: what shows records, after it and after a refusal (a record gone meanwhile). */
const recordWrite = { invalidate: () => RECORD_READS, refused: () => RECORD_READS };

/** A change of the team, refused when the viewer's standing changed under the page. */
const teamChange = (invalidate: readonly Refresh[]) => ({
  invalidate: () => invalidate,
  refused: () => TEAM_READS,
});

/**
 * Every write procedure's effects. TypeScript holds it to the contract: a write without an entry
 * doesn't compile.
 */
export const MUTATION_EFFECTS = {
  "agent.deleteThread": { invalidate: () => [orpc.agent.listThreads.key()] },
  "agent.renameThread": { invalidate: () => [orpc.agent.listThreads.key()] },
  "agent.startThread": { invalidate: () => [orpc.agent.listThreads.key()] },
  // Whether AI plugins and the copilot are ready follows the model settings.
  "ai.setApiKey": { invalidate: () => [orpc.ai.getSettings.key(), ...PLUGIN_READS] },
  "ai.updateSettings": { invalidate: () => [orpc.ai.getSettings.key(), ...PLUGIN_READS] },
  "apiKeys.create": { invalidate: () => [orpc.apiKeys.list.key()] },
  "apiKeys.revoke": { invalidate: () => [orpc.apiKeys.list.key()] },
  "attributes.create": { invalidate: () => schemaReads() },
  "attributes.delete": { invalidate: () => schemaReads("stale") },
  // A move names every field the page shows: refused when one was added or deleted meanwhile.
  "attributes.reorder": {
    invalidate: () => [orpc.objects.get.key()],
    refused: () => [orpc.objects.get.key()],
  },
  // A new name or description shows only where the field's definition does: its object's schema,
  // and the related records, which carry their fields. Records read the same until its config or
  // visibility changes.
  "attributes.update": {
    invalidate: ({ input }) =>
      input.config === undefined && input.isHidden === undefined
        ? [orpc.objects.get.key(), orpc.records.related.key()]
        : schemaReads(),
  },
  // An app's keys are revoked with it.
  "connectedApps.revoke": {
    invalidate: () => [orpc.connectedApps.list.key(), orpc.apiKeys.list.key()],
    refused: () => [orpc.connectedApps.list.key()],
  },
  "dataSources.create": {
    invalidate: () => [orpc.dataSources.list.key(), orpc.workspace.get.key()],
  },
  // Its objects go with it, and their records' activity with them.
  "dataSources.delete": {
    invalidate: () => [...DATA_SOURCE_READS, orpc.records.activity.key(), orpc.workspace.get.key()],
    retire: ({ input }) => [
      orpc.dataSources.get.key({ input: { dataSource: input.dataSource } }),
      orpc.dataSources.introspect.key({ input: { dataSource: input.dataSource } }),
    ],
  },
  "dataSources.importTables": {
    invalidate: () => [...DATA_SOURCE_READS, orpc.workspace.get.key()],
  },
  "dataSources.sync": { invalidate: () => DATA_SOURCE_READS },
  // The outcome is recorded on the source: its status, last error and when it was checked.
  "dataSources.test": {
    invalidate: () => [orpc.dataSources.list.key(), orpc.dataSources.get.key()],
  },
  // Both refused (CONFLICT) when the source the caller read moved meanwhile.
  "dataSources.update": { invalidate: () => DATA_SOURCE_READS, refused: () => DATA_SOURCE_READS },
  "dataSources.updateConnection": {
    invalidate: () => DATA_SOURCE_READS,
    refused: () => DATA_SOURCE_READS,
  },
  "layouts.restore": layoutWrite,
  "layouts.update": layoutWrite,
  // A visit to the new slug before it existed cached "Not found": it goes, so the object's page
  // reads it rather than throwing that error again. Its source counts one object more.
  "objects.create": {
    invalidate: () => [
      orpc.objects.list.key(),
      orpc.dataSources.list.key(),
      orpc.workspace.get.key(),
    ],
    refused: () => [orpc.objects.list.key()],
    retire: ({ output }) =>
      output === undefined ? [] : [orpc.objects.get.key({ input: { object: output.object.slug } })],
  },
  // Its records' activity goes with it.
  "objects.delete": {
    invalidate: () => [
      ...schemaReads(),
      orpc.dataSources.list.key(),
      orpc.records.activity.key(),
      orpc.workspace.get.key(),
    ],
    retire: ({ input }) => [
      orpc.objects.get.key({ input: { object: input.object } }),
      orpc.layouts.get.key({ input: { object: input.object, surface: "record" } }),
    ],
  },
  // One order for the sidebar, home and lists; refused (list-changed) when an object came or went.
  "objects.reorder": {
    invalidate: () => [orpc.objects.list.key(), orpc.objects.get.key()],
    refused: () => [orpc.objects.list.key()],
  },
  // The activity names records by their object's label. Names taken meanwhile are read again, so
  // the form says so next to the name.
  "objects.update": {
    invalidate: () => [...schemaReads(), orpc.records.activity.key()],
    refused: () => [orpc.objects.list.key()],
  },
  // An action may change records, or start a run.
  "plugins.runAction": { invalidate: () => [orpc.runs.list.key(), ...RECORD_READS] },
  // Its sections come and go from layouts, and views of its types follow it (`typeState`).
  "plugins.setEnabled": {
    invalidate: () => [...PLUGIN_READS, orpc.layouts.get.key(), orpc.objects.get.key()],
  },
  "plugins.setSecrets": { invalidate: () => PLUGIN_READS },
  "plugins.updateSettings": { invalidate: () => PLUGIN_READS },
  "records.comment": {
    invalidate: () => [orpc.records.events.key(), orpc.records.activity.key()],
  },
  "records.create": recordWrite,
  "records.delete": {
    ...recordWrite,
    retire: ({ input }) =>
      input.recordIds.flatMap((recordId) => readsOfRecord(input.object, recordId)),
  },
  "records.update": recordWrite,
  "records.updateMany": recordWrite,
  "runs.cancel": { invalidate: () => [orpc.runs.list.key(), orpc.runs.get.key()] },
  "views.create": { invalidate: () => [orpc.objects.get.key()] },
  // Refused (NOT_FOUND) when the view went meanwhile: another member deleted it, or its owner kept
  // it to themselves. The page then drops its tab and opens another.
  "views.delete": {
    invalidate: () => [orpc.objects.get.key()],
    refused: () => [orpc.objects.get.key()],
  },
  // A view's place among the tabs; refused (list-changed) when a view came or went meanwhile.
  "views.reorder": {
    invalidate: () => [orpc.objects.get.key()],
    refused: () => [orpc.objects.get.key()],
  },
  // A view's config saves as the grid edits it: the saved view goes into the object's cached
  // schema, which isn't read again for it. Refused, like a delete, when the view went meanwhile.
  "views.update": {
    invalidate: () => [],
    refused: () => [orpc.objects.get.key()],
    update: {
      reads: [orpc.objects.get.key()],
      write: (queryClient, { output: { view } }) => {
        queryClient.setQueriesData<ObjectWithSchema>(
          { queryKey: orpc.objects.get.key() },
          (data) => data && withView(data, view),
        );
        // A read already on its way may have left before the save: its answer would put the old
        // view back, and an open view follows what's cached. It starts over instead.
        void queryClient.invalidateQueries({
          predicate: (query) => query.state.fetchStatus === "fetching",
          queryKey: orpc.objects.get.key(),
        });
      },
    },
  },
  "workspace.acceptInvitation": { invalidate: () => [orpc.workspace.list.key()] },
  "workspace.create": { invalidate: () => [orpc.workspace.list.key()] },
  "workspace.declineInvitation": {
    invalidate: ({ input }) => [orpc.workspace.invitation.key({ input: { id: input.id } })],
  },
  "workspace.delete": { ...teamChange([]), leavesWorkspace: true },
  "workspace.invite": teamChange([orpc.workspace.invitations.key()]),
  "workspace.leave": { ...teamChange([]), leavesWorkspace: true },
  // Invitations to a removed member, their API keys and their apps' grants are revoked with them.
  "workspace.removeMember": teamChange([
    orpc.workspace.members.key(),
    orpc.workspace.invitations.key(),
    orpc.apiKeys.list.key(),
    orpc.connectedApps.list.key(),
  ]),
  "workspace.rename": teamChange([orpc.workspace.get.key(), orpc.workspace.list.key()]),
  "workspace.revokeInvitation": teamChange([orpc.workspace.invitations.key()]),
  // The viewer's own role may be the one that changed.
  "workspace.updateMemberRole": teamChange([
    orpc.workspace.members.key(),
    orpc.workspace.get.key(),
  ]),
} satisfies { readonly [Key in WriteProcedure]: MutationEffects<Key> };

/** A write's effects with their types erased: the cache holds a mutation's input and answer as `unknown`. */
type AnyEffects = Effects<unknown, unknown>;

const EFFECTS: ReadonlyMap<string, AnyEffects> = new Map(
  // SAFETY: an entry is only called with what its own procedure took and answered: a mutation's
  // variables and data, which oRPC types by the procedure its key names, or a copilot call's
  // input parsed by that procedure's input schema (`applyToolCallEffects`), without an answer.
  Object.entries(MUTATION_EFFECTS) as [string, AnyEffects][],
);

/** The effects of the write procedure at `key` (`"records.update"`); none for a read. */
export const effectsOf = (key: string): AnyEffects | undefined => EFFECTS.get(key);

const orpcMutationKey = z.tuple([z.array(z.string()), z.object({ type: z.literal("mutation") })]);

/** The procedure a mutation runs, by the key oRPC gives it; undefined for any other mutation. */
export const procedureOfMutation = (mutationKey: QueryKey | undefined): string | undefined => {
  const parsed = orpcMutationKey.safeParse(mutationKey);
  return parsed.success ? parsed.data[0].join(".") : undefined;
};

/** Refusals that won't change on another try and say the caller's read is out of date. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(["CONFLICT", "FORBIDDEN", "NOT_FOUND"]);

/**
 * Whether a write was refused because what the caller read changed under it: what it acts on is
 * gone (NOT_FOUND), taken (CONFLICT), out of the viewer's reach now (FORBIDDEN), or, for a field
 * order, no longer the list it orders (`listChangedData`).
 */
export const isRefusal = (error: Error): boolean =>
  error instanceof ORPCError &&
  (REFUSAL_CODES.has(error.code) || listChangedData.safeParse(error.data).success);

/** What settled writes leave to refresh: the families, and the queries they leave alone. */
interface Pending {
  /**
   * A write of the batch failed in a way that puts what its caller shows in doubt (its outcome is
   * unknown, or it was refused because what the caller read changed): nothing is `kept`, so the
   * rows a caller wrote into are read again with their family.
   */
  doubted: boolean;
  /** Queries a write ended (`retire`), never refetched with their family. */
  ended: Set<Query>;
  /** Queries a caller wrote the answer into (`meta.updated`): marked stale, not refetched. */
  kept: QueryKey[];
  refreshes: Refresh[];
}

const emptyBatch = (): Pending => ({ doubted: false, ended: new Set(), kept: [], refreshes: [] });

const isStaleOnly = (refresh: Refresh): refresh is { stale: QueryKey } => !Array.isArray(refresh);

/** The cached reads under `keys`. */
const queriesUnder = (queryClient: QueryClient, keys: readonly QueryKey[]): Set<Query> => {
  const cache = queryClient.getQueryCache();
  return new Set(keys.flatMap((queryKey) => cache.findAll({ queryKey })));
};

/** Cancels the requests for `ended` reads; removes those no page shows, marks the rest stale. */
const retire = async (queryClient: QueryClient, ended: ReadonlySet<Query>) => {
  if (ended.size === 0) {
    return;
  }
  await queryClient.cancelQueries({ predicate: (query) => ended.has(query) });
  await queryClient.invalidateQueries({
    predicate: (query) => ended.has(query) && query.getObserversCount() > 0,
    refetchType: "none",
  });
  queryClient.removeQueries({
    predicate: (query) => ended.has(query) && query.getObserversCount() === 0,
  });
};

/**
 * Refreshes what settled writes changed: each family once (refetched, unless every write only
 * marks it stale), leaving out the queries they ended and marking the ones a caller updated stale.
 */
const refresh = async (queryClient: QueryClient, { doubted, ended, kept, refreshes }: Pending) => {
  const updated = doubted ? new Set<Query>() : queriesUnder(queryClient, kept);
  const families = new Map<string, { queryKey: QueryKey; refetch: boolean }>();
  for (const entry of refreshes) {
    const queryKey = isStaleOnly(entry) ? entry.stale : entry;
    const hash = hashKey(queryKey);
    families.set(hash, {
      queryKey,
      refetch: !isStaleOnly(entry) || (families.get(hash)?.refetch ?? false),
    });
  }
  const left = (query: Query) => !ended.has(query) && !updated.has(query);
  await Promise.all([
    queryClient.invalidateQueries({
      predicate: (query) => updated.has(query) && !ended.has(query),
      refetchType: "none",
    }),
    ...[...families.values()].map(({ queryKey, refetch }) =>
      queryClient.invalidateQueries({
        predicate: left,
        queryKey,
        refetchType: refetch ? "active" : "none",
      }),
    ),
  ]);
};

/** Refreshes what shows records: a run writes them on the server, where no effect follows it. */
export const refreshRecordReads = (queryClient: QueryClient) =>
  refresh(queryClient, { ...emptyBatch(), refreshes: [...RECORD_READS] });

/** A settled mutation, as the MutationCache hands it over. */
interface Settled {
  data: unknown;
  error: Error | null;
  mutation: Mutation<unknown, unknown, unknown>;
  variables: unknown;
}

/**
 * Records in `batch` what a settled write leaves to refresh, after writing its answer into the
 * cache (`update`). Returns the reads it ended, to retire.
 */
const record = (
  queryClient: QueryClient,
  batch: Pending,
  effects: AnyEffects,
  { data, error, mutation, variables }: Settled,
): Set<Query> => {
  if (error === null) {
    const call = { input: variables, output: data };
    effects.update?.write(queryClient, call);
    const ended = queriesUnder(queryClient, effects.retire?.(call) ?? []);
    for (const query of ended) {
      batch.ended.add(query);
    }
    batch.refreshes.push(...effects.invalidate(call));
    batch.kept.push(...(mutation.meta?.updated ?? []));
    return ended;
  }
  const call = { input: variables, output: undefined };
  if (isOutcomeUnknown(error)) {
    // It may have been saved after all: what it may have changed shows as stored.
    batch.refreshes.push(...effects.invalidate(call), ...(effects.update?.reads ?? []));
    batch.doubted = true;
  } else if (isRefusal(error)) {
    batch.refreshes.push(...(effects.refused?.(call) ?? []));
    batch.doubted = true;
  }
  return new Set();
};

/**
 * The effects of the mutations of one query client (its MutationCache's callbacks). Writes of one
 * procedure that overlap refresh once, after the last of them settles: a refetch while another
 * is in flight would show the values from before it.
 */
export const createMutationEffects = () => {
  const inFlight = new Map<string, number>();
  const pending = new Map<string, Pending>();

  return {
    /**
     * A mutation settled: its effects apply, and the last of overlapping ones refreshes. All of
     * it is recorded, its retired reads' requests cancelled and its refetches started, before the
     * first await: a write settling meanwhile finds it, and a caller waiting for its reads
     * (`readsRefreshed`) joins those refetches. Resolves once they are done.
     */
    settled: async (queryClient: QueryClient, { data, error, mutation, variables }: Settled) => {
      const key = procedureOfMutation(mutation.options.mutationKey);
      if (key === undefined) {
        return;
      }
      const running = (inFlight.get(key) ?? 1) - 1;
      const batch = pending.get(key) ?? emptyBatch();
      if (running > 0) {
        inFlight.set(key, running);
        pending.set(key, batch);
      } else {
        inFlight.delete(key);
        pending.delete(key);
      }
      const effects = effectsOf(key);
      const ended =
        effects === undefined
          ? new Set<Query>()
          : record(queryClient, batch, effects, { data, error, mutation, variables });
      await Promise.all([
        retire(queryClient, ended),
        running === 0 ? refresh(queryClient, batch) : undefined,
      ]);
    },

    /** A mutation started. */
    started: (mutation: Mutation<unknown, unknown, unknown>) => {
      const key = procedureOfMutation(mutation.options.mutationKey);
      if (key !== undefined) {
        inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
      }
    },
  };
};

/**
 * Resolves once the reads under `keys` that a page shows were read again: joins the refetch a
 * write's effects started, else starts one. The effects don't hold up the write's promise (a
 * dialog closes as soon as the server answered); a mutation whose page goes on with what it
 * changed (a control showing the value asked for until the page has it, a form compared with
 * what's stored, a list it then picks from) returns this from its own `onSettled`, which runs
 * after the effects started and keeps the mutation pending until then.
 */
export const readsRefreshed = async (queryClient: QueryClient, keys: readonly QueryKey[]) => {
  await Promise.all(
    keys.map((queryKey) =>
      queryClient.refetchQueries({ queryKey, type: "active" }, { cancelRefetch: false }),
    ),
  );
};

/** A tool call of the copilot's that finished: the procedure it called, with the input it took. */
export interface ToolCall {
  input: unknown;
  path: ProcedurePath;
}

/**
 * Applies the effects of a write the copilot made, so the page beside it shows the change. Its
 * answer is the tool's presentation, not the procedure's, so the effects that need the answer
 * refresh their reads instead. The page beside the copilot stays where it is: a read of what the
 * call ended that it still shows is read again, so it shows that thing gone (the record page says
 * "Not found"); the others are retired. Returns the effects: none for a read, or for an input the
 * procedure's schema doesn't take.
 */
export const applyToolCallEffects = async (
  queryClient: QueryClient,
  { input, path }: ToolCall,
): Promise<AnyEffects | undefined> => {
  const effects = effectsOf(path.join("."));
  const parsed = inputSchemaOf(procedureAt(path)).safeParse(input);
  if (effects === undefined || !parsed.success) {
    return undefined;
  }
  const call = { input: parsed.data, output: undefined };
  const refreshes = [...effects.invalidate(call), ...(effects.update?.reads ?? [])];
  const ended = [...queriesUnder(queryClient, effects.retire?.(call) ?? [])];
  const unseen = new Set(ended.filter((query) => query.getObserversCount() === 0));
  // A shown read is refetched with its family; one no refetched family covers, on its own.
  const uncovered = ended.filter(
    (query) =>
      !unseen.has(query) &&
      !refreshes.some((entry) => !isStaleOnly(entry) && matchQuery({ queryKey: entry }, query)),
  );
  await retire(queryClient, unseen);
  await refresh(queryClient, {
    ...emptyBatch(),
    ended: unseen,
    refreshes: [...refreshes, ...uncovered.map((query) => query.queryKey)],
  });
  return effects;
};
