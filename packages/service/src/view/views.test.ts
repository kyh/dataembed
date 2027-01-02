import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { columnPath } from "@repo/contract/view/view-layer";
import type { View, ViewColumn } from "@repo/contract/view/view-schema";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { layers, objects, views as viewTable } from "@repo/db/drizzle-schema";
import { workspaces } from "@repo/db/drizzle-schema-auth";

import { listActivity, undoActivity } from "../activity/activity.ts";
import { deleteField } from "../field/fields.ts";
import { insertEveryoneLayer } from "../layer/layers.ts";
import { getObject } from "../object/objects.ts";
import { setPluginEnabled } from "../plugin/plugins.ts";
import { listRecords } from "../record/record-reads.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode, listChanged } from "../testing/errors.ts";
import { fieldId } from "../testing/records.ts";
import { backendOf, holdObject, noWaiterOn, waiterOn } from "../testing/row-locks.ts";
import { timed } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  addSalesColumn,
  alterSalesDemo,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";
import { describeWorkspace } from "../workspace/describe.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { deleteWorkspace } from "../workspace/workspaces.ts";
import { createView, deleteView, reorderViews, saveViewForEveryone, updateView } from "./views.ts";

const byTextOf = (left: string | null, right: string | null) =>
  String(left).localeCompare(String(right));

const BOARD = "kanban/board";
const STORM_ROUNDS = 40;

const viewNamed = (detail: ObjectDetail, name: string) => {
  const found = detail.views.find((candidate) => candidate.name === name);
  assert.ok(found, `view ${name}`);

  return found;
};

const holdLayer = async (tx: DbExecutor, viewId: string) => {
  const [held] = await tx
    .select({ id: layers.id })
    .from(layers)
    .where(and(eq(layers.viewId, viewId), isNull(layers.userId)))
    .for("update");

  assert.ok(held, "the view has everyone's layer");

  return await backendOf(tx);
};

const gridColumns = (detail: ObjectDetail, shown: View, change: ViewColumn) => {
  const listed = shown.config.columns.map((column) => column.field);
  const unlisted = detail.fields.map((row) => row.id).filter((id) => !listed.includes(id));

  return [...listed, ...unlisted].map((id) =>
    id === change.field
      ? change
      : (shown.config.columns.find((column) => column.field === id) ?? {
          field: id,
          hidden: false,
        }),
  ) satisfies ViewColumn[];
};

const hidden = (shown: View) =>
  shown.config.columns.filter((column) => column.hidden).map((column) => column.field);

const everyonesEntries = async (viewId: string) => {
  const [row] = await db
    .select({ entries: layers.entries })
    .from(layers)
    .where(and(eq(layers.viewId, viewId), isNull(layers.userId)));

  assert.ok(row, "the view has everyone's layer");

  return row.entries;
};

const keepsReading = async (viewer: Parameters<typeof getObject>[0], count: number) => {
  await runInOrder(
    Array.from({ length: 100 }, (_, read) => read),
    async () => {
      const { views } = await getObject(viewer, "deals");
      assert.equal(views.length, count, "a read lists every view its reader sees");
    },
  );
};

describe("views", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let deals: ObjectDetail;
  let memberId = "";

  const member = () =>
    sessionWorkspace({ id: memberId, name: "Mia" }, fixture.workspaceId, "member");

  const make = async (parts: Partial<Parameters<typeof createView>[1]> & { name: string }) =>
    await createView(fixture.workspace, { object: "deals", type: "table", ...parts });

  const newObject = async (table: string, columns = "") => {
    await alterSalesDemo(
      fixture.workspaceId,
      `CREATE TABLE ${table} (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text${columns})`,
    );

    return await getObject(fixture.workspace, table);
  };

  const objectOfThreeViews = async (table: string) => {
    const detail = await newObject(table);
    const [made] = detail.views;
    assert.ok(made, "an object starts with a view");
    const objectId = detail.object.id;

    const created = await runInOrder(["First", "Second", "Third"], async (name) => {
      const { view } = await createView(fixture.workspace, {
        name,
        object: objectId,
        type: "table",
      });

      return view.id;
    });

    await deleteView(fixture.workspace, { object: objectId, view: made.id });

    return { objectId, views: created };
  };

  before(async () => {
    fixture = await createTestWorkspace("Owen");
    await connectSalesDemo(fixture.workspaceId);
    memberId = await addMember(fixture.workspaceId, "member", "Mia");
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

  test("a calendar binds a date by id and refuses a field of the wrong type", async () => {
    const type = "calendar/month";
    const closing = deals.fields.find((field) => field.sourceColumn === "close_date");
    assert.ok(closing);
    const { view } = await make({ name: "Closing", options: { dateField: closing.slug }, type });
    assert.deepEqual(view.config.options[type], { dateField: closing.id });
    await assert.rejects(
      make({ name: "Calendar by stage", options: { dateField: "stage" }, type }),
      hasCode("BAD_REQUEST"),
    );
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a board stores its group-by field by id, with its options' defaults", async () => {
    const { view } = await make({ name: "Pipeline", options: { groupBy: "stage" }, type: BOARD });
    assert.equal(view.type, BOARD);
    assert.equal(view.typeState, "available");
    assert.deepEqual(view.config.options[BOARD], {
      groupBy: fieldId(deals, "stage"),
      hiddenGroups: [],
      hideEmptyGroups: false,
    });
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a board's group-by field must be a select field of the object", async () => {
    await addSalesColumn(fixture.workspaceId, "deals", "notes text", { type: "long_text" });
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
        hasCode("BAD_REQUEST")(error) &&
        error.message.includes("table, map, timeline, queue, chart, documents, kanban/board"),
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
      groupBy: fieldId(deals, "stage"),
      kind: "bar",
      measure: fieldId(deals, "amount"),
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

    assert.equal(back.view.config.options[BOARD]?.groupBy, fieldId(deals, "stage"));

    const merged = await updateView(fixture.workspace, {
      object: "deals",
      options: { hideEmptyGroups: true },
      view: view.id,
    });

    assert.deepEqual(merged.view.config.options[BOARD], {
      groupBy: fieldId(deals, "stage"),
      hiddenGroups: [],
      hideEmptyGroups: true,
    });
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

    await alterSalesDemo(fixture.workspaceId, "ALTER TABLE tasks DROP COLUMN status");
    await deleteField(fixture.workspace, { field: "status", object: "tasks" });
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
    const BOARD_VIEWS_OFF =
      "The Board views plugin (kanban) is turned off in this workspace: an admin can turn it on in Settings → Plugins.";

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
        hasCode("PRECONDITION_FAILED", BOARD_VIEWS_OFF),
      );
      await assert.rejects(
        updateView(fixture.workspace, { object: "deals", type: BOARD, view: table.id }),
        hasCode("PRECONDITION_FAILED", BOARD_VIEWS_OFF),
      );
      await assert.rejects(
        saveViewForEveryone(fixture.workspace, { object: "deals", promote: true, view: mine.id }),
        hasCode("PRECONDITION_FAILED", BOARD_VIEWS_OFF),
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
        ["table", "map", "timeline", "queue", "chart", "documents", "calendar/month"],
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
        workspaceId: fixture.workspaceId,
      })
      .returning();

    assert.ok(row);
    await insertEveryoneLayer(
      db,
      fixture.workspaceId,
      { kind: "view", viewId: row.id },
      { type: "acme/gantt" },
    );
    const detail = await getObject(fixture.workspace, "deals");
    assert.equal(viewNamed(detail, "Gantt").typeState, "unknown");
    await deleteView(fixture.workspace, { object: "deals", view: row.id });
  });

  test("a person's changes to a view are theirs alone, until saved for everyone", async () => {
    const { view } = await make({ name: "Shared" });

    const nowhere = {
      conditions: [{ field: "name", operator: "eq" as const, value: "No such deal" }],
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
    const listed = await listRecords(member(), { object: "deals", viewId: view.id });
    assert.equal(listed.records.length, 0);
    const ownersList = await listRecords(fixture.workspace, { object: "deals", viewId: view.id });
    assert.ok(ownersList.records.length > 0);

    const reset = await updateView(member(), {
      object: "deals",
      reset: ["filter"],
      view: view.id,
    });

    assert.deepEqual(reset.view.mine, ["rowHeight"]);
    assert.deepEqual(reset.view.config.filter.conditions, []);

    const sorts = [{ field: fieldId(deals, "amount"), direction: "desc" as const }];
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

    await saveViewForEveryone(fixture.workspace, {
      config: { rowHeight: "medium" },
      object: "deals",
      view: view.id,
    });
    const overtaken = viewNamed(await getObject(member(), "deals"), "Shared");
    assert.equal(overtaken.config.rowHeight, "medium");
    assert.deepEqual(overtaken.mine, []);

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
    const detail = await getObject(fixture.workspace, "deals");
    const [first] = detail.fields;
    const last = detail.fields.at(-1);
    assert.ok(first && last && first !== last, "deals has two fields");
    const { view } = await make({ name: "Widths" });

    const widened = await updateView(member(), {
      config: {
        columns: gridColumns(detail, view, { field: first.id, hidden: false, width: 320 }),
      },
      object: "deals",
      view: view.id,
    });

    assert.deepEqual(
      widened.view.mine,
      [columnPath(first.id)],
      "only the column widened is theirs",
    );

    await updateView(fixture.workspace, {
      config: { columns: gridColumns(detail, view, { field: last.id, hidden: true }) },
      object: "deals",
      view: view.id,
    });
    await saveViewForEveryone(fixture.workspace, { object: "deals", promote: true, view: view.id });
    const members = viewNamed(await getObject(member(), "deals"), "Widths");
    const column = (id: string) => members.config.columns.find((shown) => shown.field === id);
    assert.equal(column(first.id)?.width, 320);
    assert.equal(column(last.id)?.hidden, true);
    assert.deepEqual(members.mine, [columnPath(first.id)]);
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a columns write shows the columns it leaves out again", async () => {
    const name = fieldId(deals, "name");
    const amount = fieldId(deals, "amount");

    const { view } = await make({
      config: {
        columns: [
          { field: name, hidden: false },
          { field: amount, hidden: true },
        ],
        filter: { conditions: [], join: "and" },
        rowHeight: "short",
        sorts: [],
      },
      name: "Narrow",
    });

    const theirs = await updateView(member(), {
      config: { columns: [{ field: name, hidden: false }] },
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
    assert.ok(!Object.hasOwn(await everyonesEntries(view.id), columnPath(amount)));
    const members = viewNamed(await getObject(member(), "deals"), "Narrow");
    assert.deepEqual(hidden(members), []);
    assert.deepEqual(members.mine, [], "theirs went stale with everyone's change");
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a write drops the columns of fields deleted since", async () => {
    await newObject("tickets", ", priority text");

    const { view } = await createView(fixture.workspace, {
      config: {
        columns: [{ field: "priority", hidden: true }],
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
    await alterSalesDemo(fixture.workspaceId, "ALTER TABLE tickets DROP COLUMN priority");
    await deleteField(fixture.workspace, { field: "priority", object: "tickets" });
    await saveViewForEveryone(fixture.workspace, {
      config: { rowHeight: "tall" },
      object: "tickets",
      view: view.id,
    });
    assert.ok(!Object.hasOwn(await everyonesEntries(view.id), columnPath(priority.field)));
  });

  test("two changes at once each keep what they set", async () => {
    const { view } = await make({ name: "Racing" });
    const sorts = [{ field: fieldId(deals, "amount"), direction: "desc" as const }];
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
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
  });

  test("reads during reorders list every view, for the owner and for a member", async () => {
    const { view: second } = await make({ name: "Turning" });
    const { views } = await getObject(fixture.workspace, "deals");
    const order = views.map(({ id }) => id);

    const reorders = async () => {
      await runInOrder(
        Array.from({ length: 40 }, (_, turn) => turn),
        async (turn) => {
          await reorderViews(fixture.workspace, {
            object: "deals",
            views: turn % 2 === 0 ? order.toReversed() : order,
          });
        },
      );
    };

    await Promise.all([
      reorders(),
      keepsReading(fixture.workspace, views.length),
      keepsReading(member(), views.length),
    ]);
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
  });

  test("an object's last view can't be deleted", async () => {
    const detail = await getObject(fixture.workspace, "companies");
    const [only] = detail.views;
    assert.ok(only && detail.views.length === 1);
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
      const deletion = db.delete(objects).where(eq(objects.id, objectId)).execute();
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
    assert.ok(doomed !== undefined && doomed !== "");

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

    const rows = await db.select().from(layers).where(eq(layers.viewId, doomed));
    assert.deepEqual(rows, []);
  });

  test("changes and reorders in a storm don't deadlock", async () => {
    const { objectId, views } = await objectOfThreeViews("storms");

    const changes = async (id: string) => {
      await runInOrder(
        Array.from({ length: STORM_ROUNDS }, (_, round) => round),
        async (round) => {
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
        },
      );
    };

    const reorders = async (offset: number) => {
      await runInOrder(
        Array.from({ length: STORM_ROUNDS }, (_, round) => round),
        async (round) => {
          const turn = (round + offset) % views.length;
          await reorderViews(fixture.workspace, {
            object: objectId,
            views: [...views.slice(turn), ...views.slice(0, turn)],
          });
        },
      );
    };

    const outcomes = await Promise.allSettled([...views.map(changes), reorders(0), reorders(2)]);
    assert.deepEqual(
      outcomes.filter((outcome) => outcome.status === "rejected"),
      [],
    );
  });

  test("a view's change and its workspace's deletion don't deadlock", async () => {
    const doomed = await createTestWorkspace("Dee");

    try {
      await connectSalesDemo(doomed.workspaceId);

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

      const rows = await db.select().from(workspaces).where(eq(workspaces.id, doomed.workspaceId));

      assert.deepEqual(rows, []);
    } finally {
      await doomed.remove();
    }
  });

  test("a view's change doesn't wait for a team change", async () => {
    const { view } = await make({ name: "Unhurried" });
    await db.transaction(async (tx) => {
      await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, fixture.workspaceId))
        .for("no key update");
      await noWaiterOn(
        await backendOf(tx),
        updateView(fixture.workspace, {
          config: { rowHeight: "tall" },
          object: "deals",
          view: view.id,
        }),
      );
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
    assert.ok(error && listChanged()(error), `refused, not: ${error?.message}`);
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
    viewNamed(await getObject(fixture.workspace, "deals"), "Undo me");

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

    const layersListedTo = async (reader: Parameters<typeof listActivity>[0]) => {
      const { entries } = await listActivity(reader, {
        kinds: ["view_deleted"],
        limit: 5,
        object: "deals",
      });

      const entry = entries.find(({ id }) => deleted.activityIds.includes(id));
      assert.ok(entry?.kind === "view_deleted" && entry.cleared !== true, "the delete is listed");

      return entry.layers.map(({ userId }) => userId);
    };

    assert.deepEqual(
      await layersListedTo(fixture.workspace),
      [null],
      "the member's own stay theirs",
    );
    const membersRead = await layersListedTo(member());
    assert.deepEqual(membersRead.toSorted(byTextOf), [memberId, null].toSorted(byTextOf));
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

  test("a view renamed again since keeps its name when the first rename is undone", async () => {
    const { view } = await make({ name: "First" });

    const rename = async (name: string) =>
      await saveViewForEveryone(fixture.workspace, { name, object: "deals", view: view.id });

    const second = await rename("Second");
    const third = await rename("Third");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: second.activityIds }),
      hasCode("CONFLICT", /changed again since/u),
    );
    viewNamed(await getObject(fixture.workspace, "deals"), "Third");
    await undoActivity(fixture.workspace, { activityIds: third.activityIds });
    viewNamed(await getObject(fixture.workspace, "deals"), "Second");
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });
});
