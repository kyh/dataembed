// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { columnPath } from "@repo/contract/crm/view-layer";
import type { View, ViewColumn } from "@repo/contract/crm/view-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { and, eq, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, layer, view as viewTable } from "@repo/db/drizzle-schema";
import { organization } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { timed, until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  addSalesColumn,
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { listActivity, undoActivity } from "./activity";
import { deleteAttribute } from "./attributes";
import type { DbExecutor } from "./db-executor";
import { describeWorkspace } from "./describe";
import { insertEveryoneLayer } from "./layers";
import { getObject } from "./objects";
import { listRecords } from "./records";
import { deleteWorkspace, removeMember } from "./team";
import { createView, deleteView, reorderViews, saveViewForEveryone, updateView } from "./views";

const BOARD = "kanban/board";
const STORM_ROUNDS = 40;

/** A refusal of a view order that isn't the views the caller sees now. */
const listChanged = (error: Error) =>
  hasCode("BAD_REQUEST")(error) &&
  error instanceof ORPCError &&
  JSON.stringify(error.data) === JSON.stringify({ reason: "list-changed" });

const attributeId = (schema: ObjectWithSchema, slug: string) => {
  const found = schema.attributes.find((candidate) => candidate.slug === slug);
  assert.ok(found, `attribute ${slug}`);
  return found.id;
};

const viewNamed = (schema: ObjectWithSchema, name: string): View => {
  const found = schema.views.find((candidate) => candidate.name === name);
  assert.ok(found, `view ${name}`);
  return found;
};

const backendsOf = z.array(z.object({ pid: z.number() }));

/** The backend running `tx`. */
const backendOf = async (tx: DbExecutor) => {
  const [holder] = backendsOf.parse(await tx.execute(sql`SELECT pg_backend_pid() AS pid`));
  assert.ok(holder, "the transaction has a backend");
  return holder.pid;
};

/** Locks the object's row inside `tx` as a change to its list of views does. */
const holdObject = async (tx: DbExecutor, objectId: string) => {
  await tx
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(eq(crmObject.id, objectId))
    .for("no key update");
  return backendOf(tx);
};

/** Locks everyone's layer of a view inside `tx`. */
const holdLayer = async (tx: DbExecutor, viewId: string) => {
  const [held] = await tx
    .select({ id: layer.id })
    .from(layer)
    .where(and(eq(layer.viewId, viewId), isNull(layer.userId)))
    .for("update");
  assert.ok(held, "the view has everyone's layer");
  return backendOf(tx);
};

const waitersOn = async (pid: number) =>
  backendsOf.parse(
    await db.execute(
      sql`SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`,
    ),
  );

/** Waits until a transaction waits for the backend `pid`, and answers its backend. */
const waiterOn = async (pid: number) => {
  await until(async () => {
    const waiters = await waitersOn(pid);
    return waiters.length > 0;
  }, "a transaction waits for the row");
  const [waiter] = await waitersOn(pid);
  assert.ok(waiter, "it waits until the row is let go");
  return waiter.pid;
};

/**
 * The columns the grid sends for `shown` (`getViewColumns`): every field of `schema`, those the
 * view lists first, with `change` made to one of them.
 */
const gridColumns = (schema: ObjectWithSchema, shown: View, change: ViewColumn): ViewColumn[] => {
  const listed = shown.config.columns.map((column) => column.attributeId);
  const unlisted = schema.attributes.map((row) => row.id).filter((id) => !listed.includes(id));
  return [...listed, ...unlisted].map((id) =>
    id === change.attributeId
      ? change
      : (shown.config.columns.find((column) => column.attributeId === id) ?? {
          attributeId: id,
          hidden: false,
        }),
  );
};

/** The fields a view hides. */
const hidden = (shown: View) =>
  shown.config.columns.filter((column) => column.hidden).map((column) => column.attributeId);

/** The fields of everyone's layer of a view, as stored. */
const everyonesFields = async (viewId: string) => {
  const [row] = await db
    .select({ fields: layer.fields })
    .from(layer)
    .where(and(eq(layer.viewId, viewId), isNull(layer.userId)));
  assert.ok(row, "the view has everyone's layer");
  return row.fields;
};

/** Lists the deals' views again and again: every read has all `count` of them. */
const keepsReading = async (viewer: Parameters<typeof getObject>[0], count: number) => {
  for (let read = 0; read < 100; read += 1) {
    const { views } = await getObject(viewer, "deals");
    assert.equal(views.length, count, "a read lists every view its reader sees");
  }
};

describe("views", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let deals: ObjectWithSchema;
  let memberId = "";

  /** A member of the workspace, acting for themselves. */
  const member = () =>
    createWorkspaceContext({
      actor: { id: memberId, name: "Mia", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: memberId,
    });

  /** A view made by the owner: a table unless `parts` say otherwise. */
  const make = (parts: Partial<Parameters<typeof createView>[1]> & { name: string }) =>
    createView(fixture.workspace, { object: "deals", type: "table", ...parts });

  /** A new table of the Sales sample (`columns` after its id and name), as its object. */
  const newObject = async (table: string, columns = "") => {
    await alterSalesSample(
      fixture.organizationId,
      `CREATE TABLE ${table} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text${columns})`,
    );
    return await getObject(fixture.workspace, table);
  };

  /** An object of three views, each with everyone's layer. */
  const objectOfThreeViews = async (table: string) => {
    const schema = await newObject(table);
    const [made] = schema.views;
    assert.ok(made, "an object starts with a view");
    const objectId = schema.object.id;
    const created = [];
    for (const name of ["First", "Second", "Third"]) {
      const { view } = await createView(fixture.workspace, {
        name,
        object: objectId,
        type: "table",
      });
      created.push(view.id);
    }
    await deleteView(fixture.workspace, { object: objectId, view: made.id });
    return { objectId, views: created };
  };

  before(async () => {
    fixture = await createTestWorkspace("Owen");
    await connectSalesSample(fixture.organizationId);
    memberId = await addMember(fixture.organizationId, "member", "Mia");
    deals = await getObject(fixture.workspace, "deals");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a table is the default view type, and every object starts with one", async () => {
    const [all] = deals.views;
    assert.equal(all?.type, "table");
    assert.equal(all?.typeState, "available");
    assert.deepEqual(all?.mine, []);
    const { view } = await make({ name: "Big deals" });
    assert.equal(view.type, "table");
    assert.deepEqual(view.config.options, {});
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a board stores its group-by field by id, with its options' defaults", async () => {
    const { view } = await make({ name: "Pipeline", options: { groupBy: "Stage" }, type: BOARD });
    assert.equal(view.type, BOARD);
    assert.equal(view.typeState, "available");
    assert.deepEqual(view.config.options[BOARD], {
      groupBy: attributeId(deals, "stage"),
      hiddenGroups: [],
      hideEmptyGroups: false,
    });
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a board's group-by field must be a select field of the object", async () => {
    await addSalesColumn(fixture.organizationId, "deals", "notes text", { type: "long_text" });
    await assert.rejects(
      make({ name: "By notes", options: { groupBy: "notes" }, type: BOARD }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message.includes("Notes is a") &&
        error.message.includes("stage"),
    );
    await assert.rejects(
      make({ name: "No field", options: {}, type: BOARD }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message === "A Board needs groupBy: one of Deals' Select fields (stage).",
    );
    await newObject("projects");
    await assert.rejects(
      createView(fixture.workspace, {
        name: "Board",
        object: "projects",
        options: { groupBy: "name" },
        type: BOARD,
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.startsWith("Projects has no Select field"),
    );
    await assert.rejects(
      make({ name: "Gantt", type: "acme/gantt" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.includes("table, chart, kanban/board"),
    );
  });

  test("a chart stores its fields by id, and refuses one it can't measure", async () => {
    const { view } = await make({
      name: "Pipeline value",
      options: { groupBy: "stage", measure: "amount", measureFn: "sum" },
      type: "chart",
    });
    assert.deepEqual(view.config.options.chart, {
      bucket: "month",
      groupBy: attributeId(deals, "stage"),
      kind: "bar",
      measure: attributeId(deals, "amount"),
      measureFn: "sum",
    });
    await assert.rejects(
      make({ name: "By name", options: { groupBy: "stage", measure: "name" }, type: "chart" }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.includes("Name is a"),
    );
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("switching type keeps each type's options; an options change merges into them", async () => {
    const { view } = await make({ name: "Switching", options: { groupBy: "stage" }, type: BOARD });
    const table = await updateView(fixture.workspace, {
      object: "deals",
      type: "table",
      view: view.id,
    });
    assert.equal(table.view.type, "table");
    const back = await updateView(fixture.workspace, {
      object: "deals",
      type: BOARD,
      view: view.id,
    });
    assert.equal(back.view.config.options[BOARD]?.groupBy, attributeId(deals, "stage"));
    const merged = await updateView(fixture.workspace, {
      object: "deals",
      options: { hideEmptyGroups: true },
      view: view.id,
    });
    assert.deepEqual(merged.view.config.options[BOARD], {
      groupBy: attributeId(deals, "stage"),
      hiddenGroups: [],
      hideEmptyGroups: true,
    });
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a sort on a field that doesn't sort is dropped, so the view still lists", async () => {
    const { view } = await make({
      config: {
        columns: [],
        filter: { conditions: [], join: "and" },
        rowHeight: "short",
        sorts: [
          { attributeId: "company", direction: "asc" },
          { attributeId: "name", direction: "desc" },
        ],
      },
      name: "By company",
    });
    assert.deepEqual(view.config.sorts, [
      { attributeId: attributeId(deals, "name"), direction: "desc" },
    ]);
    const listed = await listRecords(fixture.workspace, { object: "deals", viewId: view.id });
    assert.ok(listed.rows.length > 0);
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a board whose field is deleted reads without it, and can still be renamed", async () => {
    await newObject("tasks", ", status text CHECK (status IN ('open', 'done'))");
    const { view } = await createView(fixture.workspace, {
      name: "Board",
      object: "tasks",
      options: { groupBy: "status", hideEmptyGroups: true },
      type: BOARD,
    });
    await deleteAttribute(fixture.workspace, { attribute: "status", object: "tasks" });
    const tasks = await getObject(fixture.workspace, "tasks");
    assert.deepEqual(viewNamed(tasks, "Board").config.options[BOARD], {
      hiddenGroups: [],
      hideEmptyGroups: true,
    });
    const renamed = await saveViewForEveryone(fixture.workspace, {
      name: "Old board",
      object: "tasks",
      view: view.id,
    });
    assert.equal(renamed.view.name, "Old board");
    await assert.rejects(
      updateView(fixture.workspace, {
        object: "tasks",
        options: { hideEmptyGroups: false },
        view: view.id,
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.startsWith("Tasks has no Select field"),
    );
  });

  test("with board views off, a board reads as such but none can be made", async () => {
    const { view: board } = await make({
      name: "Off board",
      options: { groupBy: "stage" },
      type: BOARD,
    });
    const { view: table } = await make({ name: "Off table" });
    const { view: mine } = await make({ name: "Off mine" });
    await updateView(fixture.workspace, {
      object: "deals",
      options: { groupBy: "stage" },
      type: BOARD,
      view: mine.id,
    });
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "kanban" });
    try {
      const off = await getObject(fixture.workspace, "deals");
      assert.equal(viewNamed(off, "Off board").typeState, "plugin_off");
      assert.equal(viewNamed(off, "Off table").typeState, "available");
      await assert.rejects(
        make({ name: "Refused", options: { groupBy: "stage" }, type: BOARD }),
        hasCode(
          "BAD_REQUEST",
          "Turn on the Board views plugin (Settings → Plugins) to make boards.",
        ),
      );
      await assert.rejects(
        updateView(fixture.workspace, { object: "deals", type: BOARD, view: table.id }),
        hasCode(
          "BAD_REQUEST",
          "Turn on the Board views plugin (Settings → Plugins) to make boards.",
        ),
      );
      await assert.rejects(
        saveViewForEveryone(fixture.workspace, { object: "deals", promote: true, view: mine.id }),
        hasCode(
          "BAD_REQUEST",
          "Turn on the Board views plugin (Settings → Plugins) to make boards.",
        ),
      );
      assert.equal(viewNamed(await getObject(member(), "deals"), "Off mine").type, "table");
      const renamed = await saveViewForEveryone(fixture.workspace, {
        name: "Renamed while off",
        object: "deals",
        view: board.id,
      });
      assert.equal(renamed.view.typeState, "plugin_off");
      const described = await describeWorkspace(fixture.workspace, { object: "deals" });
      assert.deepEqual(
        described.viewTypes.map((viewType) => viewType.type),
        ["table", "chart"],
      );
      assert.equal(
        described.objects[0]?.views.find((candidate) => candidate.id === board.id)?.typeState,
        "plugin_off",
      );
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "kanban" });
    }
    await deleteView(fixture.workspace, { object: "deals", view: board.id });
    await deleteView(fixture.workspace, { object: "deals", view: table.id });
    await deleteView(fixture.workspace, { object: "deals", view: mine.id });
  });

  test("a view of a type no plugin declares reads as unknown", async () => {
    const [row] = await db
      .insert(viewTable)
      .values({
        name: "Gantt",
        objectId: deals.object.id,
        organizationId: fixture.organizationId,
      })
      .returning();
    assert.ok(row);
    await insertEveryoneLayer(
      db,
      fixture.organizationId,
      { kind: "view", viewId: row.id },
      { type: "acme/gantt" },
    );
    const schema = await getObject(fixture.workspace, "deals");
    assert.equal(viewNamed(schema, "Gantt").typeState, "unknown");
    await deleteView(fixture.workspace, { object: "deals", view: row.id });
  });

  test("a person's changes to a view are theirs alone, until saved for everyone", async () => {
    const { view } = await make({ name: "Shared" });
    const nowhere = {
      conditions: [{ attributeId: "name", operator: "eq" as const, value: "No such deal" }],
    };
    const theirs = await updateView(member(), {
      config: { filter: nowhere, rowHeight: "tall" },
      object: "deals",
      view: view.id,
    });
    assert.equal(theirs.view.config.rowHeight, "tall");
    assert.deepEqual(theirs.view.mine, ["filter", "rowHeight"]);
    const owners = viewNamed(await getObject(fixture.workspace, "deals"), "Shared");
    assert.equal(owners.config.rowHeight, "short");
    assert.deepEqual(owners.mine, []);
    // A list through the view applies the reader's own filter.
    const listed = await listRecords(member(), { object: "deals", viewId: view.id });
    assert.equal(listed.rows.length, 0);
    const ownersList = await listRecords(fixture.workspace, { object: "deals", viewId: view.id });
    assert.ok(ownersList.rows.length > 0);

    const reset = await updateView(member(), {
      object: "deals",
      reset: ["filter"],
      view: view.id,
    });
    assert.deepEqual(reset.view.mine, ["rowHeight"]);
    assert.deepEqual(reset.view.config.filter.conditions, []);

    // The owner saves their own sorts for everyone: theirs leave them, and everyone has them.
    const sorts = [{ attributeId: attributeId(deals, "amount"), direction: "desc" as const }];
    await updateView(fixture.workspace, { config: { sorts }, object: "deals", view: view.id });
    const saved = await saveViewForEveryone(fixture.workspace, {
      object: "deals",
      promote: true,
      view: view.id,
    });
    assert.deepEqual(saved.view.config.sorts, sorts);
    assert.deepEqual(saved.view.mine, []);
    const members = viewNamed(await getObject(member(), "deals"), "Shared");
    assert.deepEqual(members.config.sorts, sorts);
    assert.deepEqual(members.mine, ["rowHeight"]);

    // Everyone's row height, saved since, overtakes theirs.
    await saveViewForEveryone(fixture.workspace, {
      config: { rowHeight: "medium" },
      object: "deals",
      view: view.id,
    });
    const overtaken = viewNamed(await getObject(member(), "deals"), "Shared");
    assert.equal(overtaken.config.rowHeight, "medium");
    assert.deepEqual(overtaken.mine, []);

    // A reset for everyone puts the defaults back.
    const defaults = await saveViewForEveryone(fixture.workspace, {
      object: "deals",
      reset: true,
      view: view.id,
    });
    assert.deepEqual(defaults.view.config.sorts, []);
    assert.equal(defaults.view.config.rowHeight, "short");
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a person's width on one column outlasts everyone's change to another", async () => {
    const schema = await getObject(fixture.workspace, "deals");
    const [first] = schema.attributes;
    const last = schema.attributes.at(-1);
    assert.ok(first && last && first !== last, "deals has two fields");
    const { view } = await make({ name: "Widths" });
    const widened = await updateView(member(), {
      config: {
        columns: gridColumns(schema, view, { attributeId: first.id, hidden: false, width: 320 }),
      },
      object: "deals",
      view: view.id,
    });
    assert.deepEqual(
      widened.view.mine,
      [columnPath(first.id)],
      "only the column widened is theirs",
    );

    // The owner hides another column for themselves, then saves their changes for everyone.
    await updateView(fixture.workspace, {
      config: { columns: gridColumns(schema, view, { attributeId: last.id, hidden: true }) },
      object: "deals",
      view: view.id,
    });
    await saveViewForEveryone(fixture.workspace, { object: "deals", promote: true, view: view.id });
    const members = viewNamed(await getObject(member(), "deals"), "Widths");
    const column = (id: string) => members.config.columns.find((shown) => shown.attributeId === id);
    assert.equal(column(first.id)?.width, 320);
    assert.equal(column(last.id)?.hidden, true);
    assert.deepEqual(members.mine, [columnPath(first.id)]);
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a columns write shows the columns it leaves out again", async () => {
    const name = attributeId(deals, "name");
    const amount = attributeId(deals, "amount");
    const { view } = await make({
      config: {
        columns: [
          { attributeId: name, hidden: false },
          { attributeId: amount, hidden: true },
        ],
        filter: { conditions: [], join: "and" },
        rowHeight: "short",
        sorts: [],
      },
      name: "Narrow",
    });
    const theirs = await updateView(member(), {
      config: { columns: [{ attributeId: name, hidden: false }] },
      object: "deals",
      view: view.id,
    });
    assert.deepEqual(hidden(theirs.view), []);
    assert.deepEqual(hidden(viewNamed(await getObject(fixture.workspace, "deals"), "Narrow")), [
      amount,
    ]);

    const everyones = await saveViewForEveryone(fixture.workspace, {
      config: { columns: [] },
      object: "deals",
      view: view.id,
    });
    assert.deepEqual(hidden(everyones.view), []);
    assert.ok(!Object.hasOwn(await everyonesFields(view.id), columnPath(amount)));
    const members = viewNamed(await getObject(member(), "deals"), "Narrow");
    assert.deepEqual(hidden(members), []);
    assert.deepEqual(members.mine, [], "theirs went stale with everyone's change");
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a write drops the columns of fields deleted since", async () => {
    await newObject("tickets", ", priority text");
    const { view } = await createView(fixture.workspace, {
      config: {
        columns: [{ attributeId: "priority", hidden: true }],
        filter: { conditions: [], join: "and" },
        rowHeight: "short",
        sorts: [],
      },
      name: "Tickets",
      object: "tickets",
      type: "table",
    });
    const [priority] = view.config.columns;
    assert.ok(priority, "the view lists the field");
    await deleteAttribute(fixture.workspace, { attribute: "priority", object: "tickets" });
    await saveViewForEveryone(fixture.workspace, {
      config: { rowHeight: "tall" },
      object: "tickets",
      view: view.id,
    });
    assert.ok(!Object.hasOwn(await everyonesFields(view.id), columnPath(priority.attributeId)));
  });

  test("two changes at once each keep what they set", async () => {
    const { view } = await make({ name: "Racing" });
    const sorts = [{ attributeId: attributeId(deals, "amount"), direction: "desc" as const }];
    await Promise.all([
      updateView(member(), { config: { sorts }, object: "deals", view: view.id }),
      updateView(member(), { config: { rowHeight: "tall" }, object: "deals", view: view.id }),
    ]);
    const { config } = viewNamed(await getObject(member(), "deals"), "Racing");
    assert.equal(config.rowHeight, "tall");
    assert.deepEqual(config.sorts, sorts);
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("the order applies to everyone", async () => {
    const { view: second } = await make({ name: "Second" });
    const shown = await getObject(fixture.workspace, "deals");
    const ids = shown.views.map((view) => view.id);
    await reorderViews(fixture.workspace, { object: "deals", views: ids.toReversed() });
    const reordered = await getObject(member(), "deals");
    assert.deepEqual(
      reordered.views.map((view) => view.id),
      ids.toReversed(),
    );
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: ids.slice(1) }),
      listChanged,
    );
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: [...ids, randomUUID()] }),
      listChanged,
    );
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: [...ids, ids[0] ?? ""] }),
      hasCode("BAD_REQUEST", "Name each view once."),
    );
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
  });

  test("reads during reorders list every view, for the owner and for a member", async () => {
    const { view: second } = await make({ name: "Turning" });
    const { views } = await getObject(fixture.workspace, "deals");
    const order = views.map(({ id }) => id);
    const reorders = async () => {
      for (let turn = 0; turn < 40; turn += 1) {
        await reorderViews(fixture.workspace, {
          object: "deals",
          views: turn % 2 === 0 ? order.toReversed() : order,
        });
      }
    };
    await Promise.all([
      reorders(),
      keepsReading(fixture.workspace, views.length),
      keepsReading(member(), views.length),
    ]);
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
  });

  test("an object's last view can't be deleted", async () => {
    const schema = await getObject(fixture.workspace, "companies");
    const [only] = schema.views;
    assert.ok(only && schema.views.length === 1);
    await assert.rejects(
      deleteView(fixture.workspace, { object: "companies", view: only.id }),
      hasCode("BAD_REQUEST", "Companies' last view can't be deleted: an object always has a view."),
    );
  });

  test("a reorder and its object's deletion don't deadlock", async () => {
    const { objectId, views } = await objectOfThreeViews("endings");

    const { deleting, reordering } = await db.transaction(async (tx) => {
      const holder = await holdObject(tx, objectId);
      const reorder = reorderViews(fixture.workspace, { object: objectId, views });
      const reorderer = await waiterOn(holder);
      // As its data source's deletion takes it.
      const deletion = db.delete(crmObject).where(eq(crmObject.id, objectId)).execute();
      await waiterOn(reorderer);
      return { deleting: deletion, reordering: reorder };
    });
    await Promise.all([deleting, reordering]);

    const rows = await db.select().from(viewTable).where(eq(viewTable.objectId, objectId));
    assert.deepEqual(rows, []);
  });

  test("a save for everyone and its view's deletion don't deadlock", async () => {
    const { objectId, views } = await objectOfThreeViews("saves");
    const [doomed] = views;
    assert.ok(doomed);

    // The save holds the view when the deletion comes for it; let go, it takes the person's own
    // layer, whose foreign key needs the view the deletion holds.
    const { deleting, saving } = await db.transaction(async (tx) => {
      const holder = await holdLayer(tx, doomed);
      const save = saveViewForEveryone(fixture.workspace, {
        object: objectId,
        promote: true,
        view: doomed,
      });
      const saver = await waiterOn(holder);
      const deletion = deleteView(fixture.workspace, { object: objectId, view: doomed });
      await waiterOn(saver);
      return { deleting: deletion, saving: save };
    });
    await Promise.all([deleting, saving]);

    const rows = await db.select().from(layer).where(eq(layer.viewId, doomed));
    assert.deepEqual(rows, []);
  });

  test("changes and reorders in a storm don't deadlock", async () => {
    const { objectId, views } = await objectOfThreeViews("storms");

    const changes = async (id: string) => {
      for (let round = 0; round < STORM_ROUNDS; round += 1) {
        const rowHeight = round % 2 === 0 ? "tall" : "short";
        await (round % 3 === 0
          ? saveViewForEveryone(fixture.workspace, {
              config: { rowHeight },
              name: `${id.slice(0, 8)} ${round}`,
              object: objectId,
              promote: true,
              view: id,
            })
          : updateView(member(), { config: { rowHeight }, object: objectId, view: id }));
      }
    };
    const reorders = async (offset: number) => {
      for (let round = 0; round < STORM_ROUNDS; round += 1) {
        const turn = (round + offset) % views.length;
        await reorderViews(fixture.workspace, {
          object: objectId,
          views: [...views.slice(turn), ...views.slice(0, turn)],
        });
      }
    };

    const outcomes = await Promise.allSettled([...views.map(changes), reorders(0), reorders(2)]);
    assert.deepEqual(
      outcomes.flatMap((outcome) => (outcome.status === "rejected" ? [outcome.reason] : [])),
      [],
    );
  });

  test("a view's change and its workspace's deletion don't deadlock", async () => {
    const doomed = await createTestWorkspace("Dee");
    try {
      await connectSalesSample(doomed.organizationId);
      const { view } = await createView(doomed.workspace, {
        name: "Going",
        object: "deals",
        type: "table",
      });

      const { deleting, saving } = await db.transaction(async (tx) => {
        const holder = await holdLayer(tx, view.id);
        const save = timed(
          saveViewForEveryone(doomed.workspace, {
            config: { rowHeight: "tall" },
            object: "deals",
            promote: true,
            view: view.id,
          }),
        );
        const saver = await waiterOn(holder);
        const deletion = deleteWorkspace(doomed.workspace, "Dee's workspace");
        await waiterOn(saver);
        return { deleting: deletion, saving: save };
      });
      await deleting;
      const { error } = await saving;
      assert.equal(error, null);

      const rows = await db
        .select()
        .from(organization)
        .where(eq(organization.id, doomed.organizationId));
      assert.deepEqual(rows, []);
    } finally {
      await doomed.remove();
    }
  });

  test("a view's change doesn't wait for a team change", async () => {
    const { view } = await make({ name: "Unhurried" });
    await db.transaction(async (tx) => {
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, fixture.organizationId))
        .for("no key update");
      await updateView(fixture.workspace, {
        config: { rowHeight: "tall" },
        object: "deals",
        view: view.id,
      });
    });
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a reorder checks the views as they stand once it holds the object", async () => {
    const { view: leaving } = await make({ name: "Racing away" });
    const { views } = await getObject(fixture.workspace, "deals");
    const { reordering } = await db.transaction(async (tx) => {
      const holder = await holdObject(tx, deals.object.id);
      const reorder = timed(
        reorderViews(fixture.workspace, {
          object: "deals",
          views: views.map(({ id }) => id).toReversed(),
        }),
      );
      await waiterOn(holder);
      await tx.delete(viewTable).where(eq(viewTable.id, leaving.id));
      return { reordering: reorder };
    });
    const { error } = await reordering;
    assert.ok(error && listChanged(error), `refused, not: ${error?.message}`);
  });

  test("a view's rename, move and delete are undone, its layers back with it", async () => {
    const { view } = await make({ name: "Undo me" });
    const renamed = await saveViewForEveryone(fixture.workspace, {
      name: "Renamed",
      object: "deals",
      view: view.id,
    });
    await assert.rejects(
      undoActivity(member(), { activityIds: renamed.activityIds }),
      hasCode("FORBIDDEN"),
    );
    await undoActivity(fixture.workspace, { activityIds: renamed.activityIds });
    assert.ok(viewNamed(await getObject(fixture.workspace, "deals"), "Undo me"));

    const { views: listed } = await getObject(fixture.workspace, "deals");
    const order = listed.map(({ id }) => id);
    const reordered = await reorderViews(fixture.workspace, {
      object: "deals",
      views: order.toReversed(),
    });
    await undoActivity(fixture.workspace, { activityIds: reordered.activityIds });
    const { views: back } = await getObject(fixture.workspace, "deals");
    assert.deepEqual(
      back.map(({ id }) => id),
      order,
    );

    await updateView(member(), { config: { rowHeight: "tall" }, object: "deals", view: view.id });
    const deleted = await deleteView(fixture.workspace, { object: "deals", view: view.id });
    /** Whose layers of the deleted view `reader` reads in its entry: Everyone's is null. */
    const layersListedTo = async (reader: Parameters<typeof listActivity>[0]) => {
      const { entries } = await listActivity(reader, {
        kinds: ["view_deleted"],
        limit: 5,
        object: "deals",
      });
      const entry = entries.find(({ id }) => deleted.activityIds.includes(id));
      assert.ok(entry?.kind === "view_deleted", "the delete is listed");
      return entry.layers.map(({ userId }) => userId);
    };
    assert.deepEqual(
      await layersListedTo(fixture.workspace),
      [null],
      "the member's own stay theirs",
    );
    const membersRead = await layersListedTo(member());
    assert.deepEqual(membersRead.toSorted(), [memberId, null].toSorted());
    const undone = await undoActivity(fixture.workspace, { activityIds: deleted.activityIds });
    const restored = viewNamed(await getObject(member(), "deals"), "Undo me");
    assert.equal(restored.id, view.id);
    assert.equal(restored.config.rowHeight, "tall", "the member's own change came back too");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: deleted.activityIds }),
      hasCode("CONFLICT"),
    );
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: undone.activityIds }),
      hasCode("BAD_REQUEST"),
    );
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("removing a member removes their own changes to views", async () => {
    const leaving = await addMember(fixture.organizationId, "member", "Lee");
    const lee = createWorkspaceContext({
      actor: { id: leaving, name: "Lee", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaving,
    });
    const [all] = deals.views;
    assert.ok(all);
    await updateView(lee, { config: { rowHeight: "tall" }, object: "deals", view: all.id });
    const theirs = () =>
      db
        .select({ id: layer.id })
        .from(layer)
        .where(and(eq(layer.organizationId, fixture.organizationId), eq(layer.userId, leaving)));
    const kept = await theirs();
    assert.equal(kept.length, 1);
    await removeMember(fixture.workspace, `${leaving}@example.com`);
    assert.deepEqual(await theirs(), []);
  });
});
