import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { ORPCError } from "@orpc/client";
import { MutationObserver, QueryObserver } from "@tanstack/react-query";
import type { MutationOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import { accessAt, contract } from "@repo/contract";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { View } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import type { Layout } from "@repo/contract/layout/layout-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";

import { orpc } from "./client";
import {
  applyToolCallEffects,
  isRefusal,
  MUTATION_EFFECTS,
  procedureOfMutation,
  READ_PROCEDURES,
  readsRefreshed,
} from "./mutation-effects";
import { createQueryClient } from "./query-client";

/** Every procedure of the contract of one access kind, read from its access meta. */
const proceduresOfKind = (kind: "read" | "write") =>
  Object.entries(contract)
    .flatMap(([namespace, router]) => Object.keys(router).map((name) => [namespace, name]))
    .filter((path) => accessAt(path)?.kind === kind)
    .map((path) => path.join("."))
    .toSorted();

/**
 * A read a page shows: an observer keeps it active, and `fetches` counts its requests after the
 * page's own load.
 */
const showRead = async <TData>(queryClient: QueryClient, queryKey: QueryKey, data?: TData) => {
  let fetches = 0;
  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      fetches += 1;
      return data ?? {};
    },
    queryKey,
  });
  const unsubscribe = observer.subscribe(() => null);
  await settle();
  return {
    fetches: () => fetches - 1,
    query: () => queryClient.getQueryCache().find({ exact: true, queryKey }),
    unsubscribe,
  };
};

/**
 * A read a page shows whose refetches wait for `release()`: the first load answers at once, every
 * later request stays in flight until then.
 */
const heldRead = async (queryClient: QueryClient, queryKey: QueryKey) => {
  let fetches = 0;
  const held: (() => void)[] = [];
  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      fetches += 1;
      return fetches === 1
        ? {}
        : // oxlint-disable-next-line promise/avoid-new -- a read the test answers when it chooses
          new Promise((resolve) => {
            held.push(() => resolve({}));
          });
    },
    queryKey,
  });
  const unsubscribe = observer.subscribe(() => null);
  await settle();
  return {
    fetches: () => fetches - 1,
    fetching: () =>
      queryClient.getQueryCache().find({ exact: true, queryKey })?.state.fetchStatus === "fetching",
    release: async () => {
      for (const answerRead of held.splice(0)) {
        answerRead();
      }
      await settle();
    },
    unsubscribe,
  };
};

/**
 * Runs a mutation through the query client's cache, as `useMutation` does, and then lets its
 * effects' refetches land: they run behind the mutation, which resolves without them.
 */
const run = async <TData, TVariables>(
  queryClient: QueryClient,
  options: MutationOptions<TData, Error, TVariables, unknown>,
  variables: TVariables,
) => {
  try {
    return await new MutationObserver(queryClient, options).mutate(variables);
  } finally {
    await settle();
  }
};

/** A mutation's answer, as its procedure's client returns it. */
const answer =
  <TData>(data: TData) =>
  () =>
    Promise.resolve(data);

/** A mutation that fails with `cause`. */
const refusal = (cause: Error) => () => Promise.reject(cause);

/** The toasts shown since there were `before` of them (sonner keeps every toast it was asked for). */
const toastsSince = (before: number) =>
  toast
    .getHistory()
    .slice(before)
    .flatMap((shown) => ("type" in shown ? [{ title: shown.title, type: shown.type }] : []));

const recordInput = { object: "companies", recordId: "7" };

/** One column of a board of deals by stage: its records, as the board reads them a page at a time. */
const boardColumn = (value: string | null) =>
  orpc.records.list.infiniteKey({
    initialPageParam: undefined,
    input: () => ({ group: { attributeId: "stage", value }, object: "deals" }),
  });

const deals: CrmObject = {
  approxRows: null,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "s1",
  description: null,
  icon: "box",
  id: "o1",
  labelAttributeId: null,
  labelPlural: "Deals",
  labelSingular: "Deal",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "deals",
  sourceSchema: "public",
  sourceTable: "deals",
};

const allDeals: View = {
  config: emptyViewConfig(),
  id: "v1",
  name: "All",
  objectId: deals.id,
  personal: false,
  position: 0,
  saveTurn: null,
  type: "table",
  typeState: "available",
};

const stage: Attribute = {
  columnName: "stage",
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  id: "a1",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: "Stage",
  objectId: deals.id,
  position: 0,
  slug: "stage",
  sortable: true,
  sourceType: "text",
  storage: "column",
  type: "text",
  writable: { create: true, update: true },
};

/** The board views plugin as turning it off answers it. */
const kanban: PluginInfo = {
  actions: [],
  category: "views",
  contributions: [],
  description: "Boards of records grouped by a select field.",
  followsDefault: false,
  icon: "square-kanban",
  id: "kanban",
  name: "Board views",
  secrets: [],
  settings: { schema: {}, values: {} },
  state: "disabled",
  stateMessage: null,
  tier: "default",
};

/** Deals' record page layout as a save answers it, at `revision` of the viewer's layer. */
const dealsLayout = (revision: number): Layout => ({
  contributions: [],
  diagnostics: [],
  layers: {
    everyone: { customized: false, doc: { items: {}, order: {} }, revision: 0 },
    me: { customized: revision > 0, doc: { items: {}, order: {} }, revision },
  },
  object: { id: deals.id, labelPlural: deals.labelPlural, slug: deals.slug },
  offered: [],
  slots: [],
  surface: "record",
});

describe("the effects table", () => {
  test("has an entry for every write procedure, and lists every read as one", () => {
    assert.deepEqual(Object.keys(MUTATION_EFFECTS).toSorted(), proceduresOfKind("write"));
    assert.deepEqual([...READ_PROCEDURES].toSorted(), proceduresOfKind("read"));
  });

  test("names a mutation's procedure by the key oRPC gives it", () => {
    assert.equal(procedureOfMutation(orpc.records.updateMany.mutationKey()), "records.updateMany");
    assert.equal(
      procedureOfMutation(orpc.records.list.queryKey({ input: { object: "x" } })),
      undefined,
    );
    assert.equal(procedureOfMutation(["sign-out"]), undefined);
    assert.equal(procedureOfMutation(orpc.records.key()), undefined);
  });

  test("a refusal is an answer that says the caller's read is out of date", () => {
    for (const code of ["CONFLICT", "FORBIDDEN", "NOT_FOUND"]) {
      assert.equal(isRefusal(new ORPCError(code)), true, code);
    }
    const changed = new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" } });
    assert.equal(isRefusal(changed), true);
    for (const error of [
      new ORPCError("BAD_REQUEST"),
      new ORPCError("UNAUTHORIZED"),
      new Error("Failed to fetch"),
    ]) {
      assert.equal(isRefusal(error), false, error.message);
    }
  });
});

describe("a mutation's effects", () => {
  test("a grid's cell edit refreshes record reads, keeps its own rows, and leaves the workspace alone", async () => {
    const queryClient = createQueryClient();
    const gridKey = orpc.records.list.queryKey({ input: { object: "companies" } });
    const grid = await showRead(queryClient, gridKey);
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const activity = await showRead(queryClient, orpc.records.activity.queryKey({ input: {} }));
    const summary = await showRead(queryClient, orpc.workspace.get.queryKey({ input: {} }));
    const objects = await showRead(queryClient, orpc.objects.list.queryKey({ input: {} }));

    await run(
      queryClient,
      orpc.records.updateMany.mutationOptions({
        meta: { updated: [gridKey] },
        mutationFn: answer({ records: [] }),
      }),
      { object: "companies", updates: [{ recordId: "7", values: { name: "Acme" } }] },
    );

    assert.equal(grid.fetches(), 0, "the grid keeps the rows it wrote");
    assert.equal(grid.query()?.state.isInvalidated, true, "until its next natural refetch");
    assert.equal(record.fetches(), 1);
    assert.equal(activity.fetches(), 1, "the home feed shows the change");
    assert.equal(summary.fetches(), 0, "the workspace summary didn't change");
    assert.equal(objects.fetches(), 0);
  });

  test("a view's save writes the saved view into the cached schema instead of reading it again", async () => {
    const queryClient = createQueryClient();
    const mine = { ...allDeals, id: "v2", name: "Mine" };
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
      { attributes: [], object: deals, views: [allDeals, mine] },
    );
    const saved = { ...allDeals, config: { ...allDeals.config, rowHeight: "tall" as const } };

    await run(
      queryClient,
      orpc.views.update.mutationOptions({ mutationFn: answer({ view: saved }) }),
      { object: deals.id, view: allDeals.id },
    );

    assert.equal(schema.fetches(), 0);
    assert.deepEqual(schema.query()?.state.data, {
      attributes: [],
      object: deals,
      views: [saved, mine],
    });
  });

  test("an older save's answer, coming last, doesn't put its value back", async () => {
    const queryClient = createQueryClient();
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
      { attributes: [], object: deals, views: [allDeals] },
    );
    const answered = (rowHeight: "medium" | "tall", turn: number, draft = "draft") => ({
      ...allDeals,
      config: { ...allDeals.config, rowHeight },
      saveTurn: { draft, turn },
    });
    const saved = (view: View) =>
      run(queryClient, orpc.views.update.mutationOptions({ mutationFn: answer({ view }) }), {
        object: deals.id,
        view: allDeals.id,
      });

    const newest = answered("tall", 2);
    await saved(newest);
    await saved(answered("medium", 1));
    assert.deepEqual(schema.query()?.state.data, {
      attributes: [],
      object: deals,
      views: [newest],
    });

    const other = answered("medium", 1, "another draft");
    await saved(other);
    assert.deepEqual(
      schema.query()?.state.data,
      { attributes: [], object: deals, views: [other] },
      "only a draft's own turns have an order",
    );
  });

  test("a read on its way when a view saves can't put the old view back", async () => {
    const queryClient = createQueryClient();
    const queryKey = orpc.objects.get.queryKey({ input: { object: "deals" } });
    const before = { attributes: [], object: deals, views: [allDeals] };
    const saved = { ...allDeals, config: { ...allDeals.config, rowHeight: "tall" as const } };
    const after = { ...before, views: [saved] };
    const answers: (() => void)[] = [];
    let reads = 0;
    const observer = new QueryObserver(queryClient, {
      queryFn: () => {
        reads += 1;
        if (reads === 1) {
          return before;
        }
        // The second read left before the save, and answers the view as it was.
        return reads === 2
          ? // oxlint-disable-next-line promise/avoid-new -- a read the test answers when it chooses
            new Promise((resolve) => {
              answers.push(() => resolve(before));
            })
          : after;
      },
      queryKey,
    });
    const unsubscribe = observer.subscribe(() => null);
    await settle();

    void queryClient.refetchQueries({ queryKey });
    await settle();
    await run(
      queryClient,
      orpc.views.update.mutationOptions({ mutationFn: answer({ view: saved }) }),
      { object: deals.id, view: allDeals.id },
    );
    for (const answerRead of answers.splice(0)) {
      answerRead();
    }
    await settle();

    assert.deepEqual(queryClient.getQueryData(queryKey), after);
    assert.equal(reads, 3);
    unsubscribe();
  });

  test("a data source's test refreshes what shows the outcome it recorded", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(queryClient, orpc.dataSources.list.queryKey({ input: {} }));
    const detail = await showRead(
      queryClient,
      orpc.dataSources.get.queryKey({ input: { dataSource: "s1" } }),
    );
    await run(
      queryClient,
      orpc.dataSources.test.mutationOptions({
        mutationFn: answer({ kind: "auth", message: "No", ok: false }),
      }),
      { dataSource: "s1" },
    );
    assert.deepEqual([list.fetches(), detail.fetches()], [1, 1]);
  });

  test("a data source's save refused because it moved reads the source again", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(queryClient, orpc.dataSources.list.queryKey({ input: {} }));
    const detail = await showRead(
      queryClient,
      orpc.dataSources.get.queryKey({ input: { dataSource: "s1" } }),
    );
    const moved = refusal(new ORPCError("CONFLICT", { message: "It changed meanwhile." }));
    await assert.rejects(
      run(queryClient, orpc.dataSources.update.mutationOptions({ mutationFn: moved }), {
        dataSource: "s1",
        name: "Warehouse",
      }),
    );
    assert.deepEqual([list.fetches(), detail.fetches()], [1, 1]);
    await assert.rejects(
      run(queryClient, orpc.dataSources.updateConnection.mutationOptions({ mutationFn: moved }), {
        connection: {
          database: "app",
          host: "db.example.com",
          kind: "postgres",
          password: "secret",
          username: "reader",
        },
        dataSource: "s1",
      }),
    );
    assert.deepEqual([list.fetches(), detail.fetches()], [2, 2]);
  });

  test("a new object refreshes the data sources, which count their objects", async () => {
    const queryClient = createQueryClient();
    const sources = await showRead(queryClient, orpc.dataSources.list.queryKey({ input: {} }));
    await run(
      queryClient,
      orpc.objects.create.mutationOptions({
        mutationFn: answer({ attributes: [], object: deals, views: [allDeals] }),
      }),
      { labelPlural: "Deals", labelSingular: "Deal" },
    );
    assert.equal(sources.fetches(), 1);
  });

  test("removing a member refreshes the API keys and apps revoked with them", async () => {
    const queryClient = createQueryClient();
    const keys = await showRead(queryClient, orpc.apiKeys.list.queryKey({ input: {} }));
    const apps = await showRead(queryClient, orpc.connectedApps.list.queryKey({ input: {} }));
    await run(
      queryClient,
      orpc.workspace.removeMember.mutationOptions({ mutationFn: answer({ removed: true }) }),
      { email: "ada@example.com" },
    );
    assert.deepEqual([keys.fetches(), apps.fetches()], [1, 1]);
  });

  test("reordering an object's views reads its schema again, and nothing of its records", async () => {
    const queryClient = createQueryClient();
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    const records = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "deals" } }),
    );
    await run(
      queryClient,
      orpc.views.reorder.mutationOptions({ mutationFn: answer({ ok: true }) }),
      {
        object: "deals",
        views: ["v2", "v1"],
      },
    );
    assert.equal(schema.fetches(), 1);
    assert.equal(records.fetches(), 0);
  });

  test("a save or delete of a view gone meanwhile reads the object's views again", async () => {
    // Another member deleted it, or its owner kept it to themselves: the server answers NOT_FOUND.
    const queryClient = createQueryClient();
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    const gone = refusal(new ORPCError("NOT_FOUND", { message: `Deals has no view "v1".` }));
    await assert.rejects(
      run(queryClient, orpc.views.update.mutationOptions({ mutationFn: gone }), {
        config: { rowHeight: "tall" },
        object: deals.id,
        view: allDeals.id,
      }),
    );
    assert.equal(schema.fetches(), 1, "the page drops the view's tab and opens another");
    await assert.rejects(
      run(queryClient, orpc.views.delete.mutationOptions({ mutationFn: gone }), {
        object: deals.id,
        view: allDeals.id,
      }),
    );
    assert.equal(schema.fetches(), 2);
  });

  test("a board's card move reads none of its columns again: it wrote the two it changed", async () => {
    const queryClient = createQueryClient();
    const columns = await Promise.all(
      ["lead", "won", null].map((value) => showRead(queryClient, boardColumn(value))),
    );
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    await run(
      queryClient,
      orpc.records.update.mutationOptions({
        meta: { updated: ["lead", "won", null].map(boardColumn) },
        mutationFn: answer({ record: { id: "7", readBack: false as const } }),
      }),
      { object: "deals", recordId: "7", values: { stage: "won" } },
    );
    assert.deepEqual(
      columns.map((read) => read.fetches()),
      [0, 0, 0],
    );
    assert.equal(record.fetches(), 1, "the record's own page shows the new stage");
  });

  test("deleting an object retires its reads: the page's is kept stale, a cached one dropped", async () => {
    const queryClient = createQueryClient();
    const shown = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    // A page of another object that was open earlier: its read stays cached, unobserved.
    const closed = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "projects" } }),
    );
    closed.unsubscribe();
    const other = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "people" } }),
    );
    const list = await showRead(queryClient, orpc.objects.list.queryKey({ input: {} }));
    const activity = await showRead(queryClient, orpc.records.activity.queryKey({ input: {} }));

    const remove = (object: string) =>
      run(
        queryClient,
        orpc.objects.delete.mutationOptions({ mutationFn: answer({ deleted: true }) }),
        { object },
      );
    await remove("deals");
    assert.equal(shown.fetches(), 0, "the deleted object's page doesn't ask for it again");
    assert.equal(shown.query()?.state.isInvalidated, true, "it is read again if ever shown again");
    assert.equal(other.fetches(), 1, "other objects' schemas may have changed (references)");
    assert.equal(list.fetches(), 1);
    assert.equal(activity.fetches(), 1, "its records' activity goes with it");

    // The page leaves; a later delete refreshes the family without reading the dead object.
    shown.unsubscribe();
    await remove("projects");
    assert.equal(closed.query(), undefined, "a read no page shows goes");
    assert.equal(shown.fetches(), 0);
    assert.equal(other.fetches(), 2);
  });

  test("deleting an object retires its record page's layout, read by the slug it was called with", async () => {
    const queryClient = createQueryClient();
    const dealsPage = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { object: "deals", surface: "record" } }),
    );
    const peoplePage = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { object: "people", surface: "record" } }),
    );
    const home = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { surface: "home" } }),
    );
    await run(
      queryClient,
      orpc.objects.delete.mutationOptions({ mutationFn: answer({ deleted: true }) }),
      { object: "deals" },
    );
    assert.equal(dealsPage.fetches(), 0);
    assert.equal(dealsPage.query()?.state.isInvalidated, true);
    assert.equal(peoplePage.fetches(), 1, "record layouts follow the fields their options name");
    assert.equal(home.fetches(), 0);
  });

  test("a layout save writes its answer into its page's read; only that surface's history is read again", async () => {
    const queryClient = createQueryClient();
    const target = { object: "deals", surface: "record" as const };
    const page = await showRead(queryClient, orpc.layouts.get.queryKey({ input: target }));
    const people = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { object: "people", surface: "record" } }),
    );
    const home = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { surface: "home" } }),
    );
    const history = await showRead(
      queryClient,
      orpc.layouts.history.queryKey({ input: { ...target, audience: "me" } }),
    );
    const homeHistory = await showRead(
      queryClient,
      orpc.layouts.history.queryKey({ input: { audience: "me", surface: "home" } }),
    );
    const saved = { layout: dealsLayout(1) };
    const save = (mutationFn: () => Promise<{ layout: Layout }>) =>
      run(queryClient, orpc.layouts.update.mutationOptions({ mutationFn }), {
        ...target,
        audience: "me" as const,
        ops: [{ id: "core-record/related", op: "hide" as const }],
        revision: 0,
      });

    await save(answer(saved));
    assert.equal(page.fetches(), 0, "the page shows the answer, not a refetch");
    assert.deepEqual(page.query()?.state.data, saved);
    assert.deepEqual([people.fetches(), home.fetches()], [0, 0]);
    assert.deepEqual([history.fetches(), homeHistory.fetches()], [1, 0]);

    // Someone saved it meanwhile: the surface's layouts and history are read again.
    await assert.rejects(
      save(refusal(new ORPCError("CONFLICT", { data: { reason: "layout-changed" } }))),
    );
    assert.deepEqual([page.fetches(), people.fetches(), home.fetches()], [1, 1, 0]);
    assert.deepEqual([history.fetches(), homeHistory.fetches()], [2, 0]);
  });

  test("turning a plugin on or off reads layouts and objects again; a move of objects reads their order", async () => {
    const queryClient = createQueryClient();
    const shell = await showRead(
      queryClient,
      orpc.layouts.get.queryKey({ input: { surface: "shell" } }),
    );
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    const list = await showRead(queryClient, orpc.objects.list.queryKey({ input: {} }));
    await run(
      queryClient,
      orpc.plugins.setEnabled.mutationOptions({ mutationFn: answer({ plugin: kanban }) }),
      {
        enabled: false,
        pluginId: "kanban",
      },
    );
    assert.deepEqual([shell.fetches(), schema.fetches(), list.fetches()], [1, 1, 0]);
    await run(
      queryClient,
      orpc.objects.reorder.mutationOptions({ mutationFn: answer({ ok: true }) }),
      { objects: ["deals", "people"] },
    );
    assert.deepEqual([shell.fetches(), schema.fetches(), list.fetches()], [1, 2, 1]);
    await assert.rejects(
      run(
        queryClient,
        orpc.objects.reorder.mutationOptions({
          mutationFn: refusal(new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" } })),
        }),
        { objects: ["deals"] },
      ),
    );
    assert.deepEqual([schema.fetches(), list.fetches()], [2, 2]);
  });

  test("creating an object drops a cached 'not found' of its slug", async () => {
    const queryClient = createQueryClient();
    const missing = orpc.objects.get.queryKey({ input: { object: "deals" } });
    await assert.rejects(
      queryClient.query({ queryFn: refusal(new ORPCError("NOT_FOUND")), queryKey: missing }),
    );
    await run(
      queryClient,
      orpc.objects.create.mutationOptions({
        mutationFn: answer({ attributes: [], object: deals, views: [allDeals] }),
      }),
      { labelPlural: "Deals", labelSingular: "Deal" },
    );
    assert.equal(queryClient.getQueryCache().find({ queryKey: missing }), undefined);
  });

  test("deleting a record retires that record's reads and refreshes the lists", async () => {
    const queryClient = createQueryClient();
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const events = await showRead(
      queryClient,
      orpc.records.events.queryKey({ input: recordInput }),
    );
    const another = await showRead(
      queryClient,
      orpc.records.get.queryKey({ input: { ...recordInput, recordId: "8" } }),
    );
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies" } }),
    );

    await run(
      queryClient,
      orpc.records.delete.mutationOptions({ mutationFn: answer({ deleted: 1 }) }),
      { object: "companies", recordIds: ["7"] },
    );

    assert.deepEqual([record.fetches(), events.fetches()], [0, 0]);
    assert.deepEqual([another.fetches(), list.fetches()], [1, 1]);
  });

  test("overlapping saves of one procedure refresh once, after the last settles", async () => {
    const queryClient = createQueryClient();
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const answers: (() => void)[] = [];
    const save = () =>
      run(
        queryClient,
        orpc.records.update.mutationOptions({
          mutationFn: () =>
            // oxlint-disable-next-line promise/avoid-new -- a save the test answers when it chooses
            new Promise((resolve) => {
              answers.push(() => resolve({ record: { id: "7", readBack: false } }));
            }),
        }),
        { ...recordInput, values: { name: "Acme" } },
      );
    const first = save();
    const second = save();
    await settle();
    answers[0]?.();
    await first;
    assert.equal(record.fetches(), 0, "a refetch now would show the second save's old value");
    answers[1]?.();
    await second;
    assert.equal(record.fetches(), 1);
  });

  test("a grid's own rows are read again when an overlapping save of them was refused", async () => {
    const queryClient = createQueryClient();
    const gridKey = orpc.records.list.queryKey({ input: { object: "companies" } });
    const grid = await showRead(queryClient, gridKey);
    const answers: { reject: (error: Error) => void; resolve: (data: { records: [] }) => void }[] =
      [];
    const save = () =>
      run(
        queryClient,
        orpc.records.updateMany.mutationOptions({
          meta: { updated: [gridKey] },
          mutationFn: () =>
            // oxlint-disable-next-line promise/avoid-new -- a save the test answers when it chooses
            new Promise<{ records: [] }>((resolve, reject) => {
              answers.push({ reject, resolve });
            }),
        }),
        { object: "companies", updates: [{ recordId: "7", values: { name: "Acme" } }] },
      );
    const refused = save();
    const saved = save();
    await settle();
    answers[0]?.reject(new ORPCError("NOT_FOUND", { message: "That record is gone." }));
    await assert.rejects(refused);
    answers[1]?.resolve({ records: [] });
    await saved;
    assert.equal(grid.fetches(), 1, "the record that went leaves the grid");
  });

  test("a failure is a toast, unless the caller shows it; a write's warning is a note", async () => {
    const queryClient = createQueryClient();
    const before = toast.getHistory().length;
    const refused = refusal(new ORPCError("BAD_REQUEST", { message: "Names can't be empty." }));
    await assert.rejects(
      run(queryClient, orpc.views.create.mutationOptions({ mutationFn: refused }), {
        name: "x",
        object: deals.id,
      }),
    );
    await assert.rejects(
      run(
        queryClient,
        orpc.views.create.mutationOptions({ meta: { errorToast: false }, mutationFn: refused }),
        { name: "x", object: deals.id },
      ),
    );
    await run(
      queryClient,
      orpc.records.create.mutationOptions({
        mutationFn: answer({
          records: [],
          warning: {
            attributeIds: [],
            code: "RECORDING_DELAYED" as const,
            message: "Saved; its activity is still being recorded.",
            recordIds: [],
          },
        }),
      }),
      { object: "companies", records: [{ values: {} }] },
    );
    assert.deepEqual(toastsSince(before), [
      { title: "Names can't be empty.", type: "error" },
      { title: "Saved; its activity is still being recorded.", type: "info" },
    ]);
  });

  test("a refusal of the viewer's standing re-reads the team; another failure doesn't", async () => {
    const queryClient = createQueryClient();
    const members = await showRead(queryClient, orpc.workspace.members.queryKey({ input: {} }));
    const summary = await showRead(queryClient, orpc.workspace.get.queryKey({ input: {} }));
    const changeRole = (error: Error) =>
      run(
        queryClient,
        orpc.workspace.updateMemberRole.mutationOptions({ mutationFn: refusal(error) }),
        { email: "ada@acme.com", role: "admin" },
      );

    await assert.rejects(changeRole(new ORPCError("BAD_REQUEST")));
    assert.deepEqual([members.fetches(), summary.fetches()], [0, 0]);
    await assert.rejects(changeRole(new ORPCError("FORBIDDEN")));
    assert.deepEqual([members.fetches(), summary.fetches()], [1, 1]);
  });

  test("a record write whose outcome is unknown refreshes what it may have changed", async () => {
    const queryClient = createQueryClient();
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const lost = new ORPCError("OUTCOME_UNKNOWN", { data: { recordIds: ["7"] } });
    await assert.rejects(
      run(queryClient, orpc.records.update.mutationOptions({ mutationFn: refusal(lost) }), {
        ...recordInput,
        values: { name: "Acme" },
      }),
    );
    assert.equal(record.fetches(), 1);
  });

  test("a write resolves once the server answered, while its reads are still being read again", async () => {
    const queryClient = createQueryClient();
    const schema = await heldRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );

    // A field deleted from a dialog: the dialog closes when the mutation resolves.
    const deleted = run(
      queryClient,
      orpc.attributes.delete.mutationOptions({ mutationFn: answer({ deleted: true }) }),
      { attribute: stage.id, object: deals.id },
    );
    await settle();
    assert.equal(queryClient.isMutating(), 0, "the write resolved");
    assert.equal(schema.fetching(), true, "the schema is read again behind it");

    await schema.release();
    await deleted;
    assert.equal(schema.fetching(), false);
    assert.equal(schema.fetches(), 1);
  });

  test("a mutation that waits for its reads stays pending until they were read again, once", async () => {
    const queryClient = createQueryClient();
    const schema = await heldRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );

    const created = run(
      queryClient,
      orpc.views.create.mutationOptions({
        mutationFn: answer({ view: { ...allDeals, id: "v2", name: "Mine" } }),
        onSettled: (_answer, _error, _input, _onMutateResult, { client }) =>
          readsRefreshed(client, [orpc.objects.get.key()]),
      }),
      { name: "Mine", object: deals.id },
    );
    await settle();
    assert.equal(queryClient.isMutating(), 1, "pending: the new view's tab isn't read yet");

    await schema.release();
    await created;
    assert.equal(queryClient.isMutating(), 0);
    assert.equal(schema.fetches(), 1, "it joined the refetch its effects started");
  });

  test("renaming a field reads its schema again, not the records; a config change reads both", async () => {
    const queryClient = createQueryClient();
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    const grid = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "deals" } }),
    );
    const record = await showRead(
      queryClient,
      orpc.records.get.queryKey({ input: { object: "deals", recordId: "7" } }),
    );
    // Related records carry their fields, labels included.
    const related = await showRead(
      queryClient,
      orpc.records.related.queryKey({ input: { object: "companies", recordId: "3" } }),
    );
    const update = (change: {
      config?: { options: never[] };
      isHidden?: boolean;
      label?: string;
    }) =>
      run(
        queryClient,
        orpc.attributes.update.mutationOptions({ mutationFn: answer({ attribute: stage }) }),
        { attribute: stage.id, object: deals.id, ...change },
      );

    await update({ label: "Phase" });
    assert.deepEqual(
      [schema.fetches(), related.fetches(), grid.fetches(), record.fetches()],
      [1, 1, 0, 0],
    );

    await update({ isHidden: true });
    assert.deepEqual(
      [schema.fetches(), related.fetches(), grid.fetches(), record.fetches()],
      [2, 2, 1, 1],
    );

    await update({ config: { options: [] } });
    assert.deepEqual([grid.fetches(), record.fetches()], [2, 2]);
  });
});

describe("a plugin action's effects", () => {
  test("refresh every read of records a page shows, and nothing else", async () => {
    const queryClient = createQueryClient();
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const events = await showRead(
      queryClient,
      orpc.records.events.queryKey({ input: recordInput }),
    );
    const related = await showRead(
      queryClient,
      orpc.records.related.queryKey({ input: recordInput }),
    );
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies" } }),
    );
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "companies" } }),
    );

    await run(
      queryClient,
      orpc.plugins.runAction.mutationOptions({
        mutationFn: answer({ data: null, kind: "result", message: null }),
      }),
      { actionId: "echo", input: {}, pluginId: "test-kit", target: {} },
    );

    assert.deepEqual(
      [record.fetches(), events.fetches(), related.fetches(), list.fetches()],
      [1, 1, 1, 1],
    );
    assert.equal(schema.fetches(), 0);
  });
});

describe("a copilot tool call's effects", () => {
  test("a data source's test refreshes what shows its outcome, like the form's", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(queryClient, orpc.dataSources.list.queryKey({ input: {} }));
    const effects = await applyToolCallEffects(queryClient, {
      input: { dataSource: "Workspace database" },
      path: ["dataSources", "test"],
    });
    assert.ok(effects);
    assert.equal(list.fetches(), 1);
  });

  test("a write refreshes what the procedure's mutation would, without its answer", async () => {
    const queryClient = createQueryClient();
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals" } }),
    );
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));

    // The tool's answer is its presentation: the saved view is read instead of written in.
    const effects = await applyToolCallEffects(queryClient, {
      input: { config: { rowHeight: "tall" }, object: "deals", view: "All" },
      path: ["views", "update"],
    });
    assert.ok(effects);
    assert.deepEqual([schema.fetches(), record.fetches()], [1, 0]);

    await applyToolCallEffects(queryClient, {
      input: { object: "companies", recordId: "7", values: { name: "Acme" } },
      path: ["records", "update"],
    });
    assert.equal(record.fetches(), 1);
  });

  test("a read and a malformed input change nothing", async () => {
    const queryClient = createQueryClient();
    const sources = await showRead(queryClient, orpc.dataSources.list.queryKey({ input: {} }));

    const read = await applyToolCallEffects(queryClient, {
      input: {},
      path: ["dataSources", "list"],
    });
    const malformed = await applyToolCallEffects(queryClient, {
      input: { name: 7 },
      path: ["dataSources", "delete"],
    });
    assert.deepEqual([read, malformed], [undefined, undefined]);
    assert.equal(sources.fetches(), 0);

    await applyToolCallEffects(queryClient, {
      input: { dataSource: "Warehouse" },
      path: ["dataSources", "delete"],
    });
    assert.equal(sources.fetches(), 1);
  });

  test("a deletion re-reads what the page beside the copilot shows of it, and drops the rest", async () => {
    const queryClient = createQueryClient();
    // The record's page is open beside the copilot; its timeline was read earlier, then left.
    const record = await showRead(queryClient, orpc.records.get.queryKey({ input: recordInput }));
    const events = await showRead(
      queryClient,
      orpc.records.events.queryKey({ input: recordInput }),
    );
    events.unsubscribe();

    await applyToolCallEffects(queryClient, {
      input: { object: recordInput.object, recordIds: [recordInput.recordId] },
      path: ["records", "delete"],
    });
    assert.equal(record.fetches(), 1, "the page stays, and reads that the record is gone");
    assert.equal(events.query(), undefined, "a read no page shows goes");
  });
});
