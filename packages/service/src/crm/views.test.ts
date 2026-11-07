import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import type { View } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, view as viewTable } from "@repo/db/drizzle-schema";
import { member as memberTable, organization } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { timed, until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  apiKeyWorkspace,
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createAttribute, deleteAttribute } from "./attributes";
import type { DbExecutor } from "./db-executor";
import { describeWorkspace } from "./describe";
import { createObject, deleteObject, getObject } from "./objects";
import { listRecords } from "./records";
import { deleteWorkspace, removeMember } from "./team";
import { createView, deleteView, reorderViews, updateView } from "./views";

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

/** A view id that sorts where `prefix` does. */
const viewIdAt = (prefix: string) => `${prefix}${randomUUID().slice(prefix.length)}`;

const backendsOf = z.array(z.object({ pid: z.number() }));

/** Locks the view's row inside `tx`, and answers the backend holding it. */
const holdRow = async (tx: DbExecutor, id: string) => {
  await tx.select({ id: viewTable.id }).from(viewTable).where(eq(viewTable.id, id)).for("update");
  const [holder] = backendsOf.parse(await tx.execute(sql`SELECT pg_backend_pid() AS pid`));
  assert.ok(holder, "the transaction has a backend");
  return holder.pid;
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
 * Runs `update` while another transaction holds the view's row, which writes `change` only once
 * the update waits for it: whatever the update read before waiting can't have seen the change.
 */
const updateOverHeldRow = async (
  id: string,
  change: Partial<typeof viewTable.$inferInsert>,
  update: () => ReturnType<typeof updateView>,
) => {
  const { updating } = await db.transaction(async (tx) => {
    const holder = await holdRow(tx, id);
    const started = update();
    await waiterOn(holder);
    await tx.update(viewTable).set(change).where(eq(viewTable.id, id));
    return { updating: started };
  });
  await updating;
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

  /** A view made by the owner: a shared table unless `parts` say otherwise. */
  const make = (parts: Partial<Parameters<typeof createView>[1]> & { name: string }) =>
    createView(fixture.workspace, { object: "deals", personal: false, type: "table", ...parts });

  const setPersonal = (id: string, personal: boolean) =>
    updateView(fixture.workspace, { object: "deals", personal, view: id });

  /** A view's row as a test makes it, to pick where its id sorts. */
  const viewRow = (objectId: string, id: string, position: number, ownerUserId: string | null) => ({
    config: emptyViewConfig(),
    id,
    name: id.slice(0, 8),
    objectId,
    organizationId: fixture.organizationId,
    ownerUserId,
    position,
    type: "table",
  });

  /**
   * An object whose views are one of the owner's and two shared. The personal one comes first by
   * id, by position and in the table, so a statement over all three reaches it first on any plan:
   * without the shared views' locks it would hold it and wait for them.
   */
  const objectOfThreeViews = async (labelPlural: string, labelSingular: string) => {
    const schema = await createObject(fixture.workspace, {
      icon: "box",
      labelPlural,
      labelSingular,
    });
    const [made] = schema.views;
    assert.ok(made, "an object starts with a view");
    const objectId = schema.object.id;
    const personal = viewRow(objectId, viewIdAt("00000000"), 0, fixture.workspace.userId);
    const shared = viewRow(objectId, viewIdAt("7fffffff"), 1, null);
    const held = viewRow(objectId, viewIdAt("ffffffff"), 2, null);
    await db.insert(viewTable).values([personal, shared, held]);
    await deleteView(fixture.workspace, { object: objectId, view: made.id });
    return { held, objectId, personal, shared };
  };

  before(async () => {
    fixture = await createTestWorkspace("Owen");
    await bootstrapTestWorkspace(fixture.organizationId);
    memberId = await addMember(fixture.organizationId, "member", "Mia");
    deals = await getObject(fixture.workspace, "deals");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a table is the default view type, and every object starts with one everyone sees", async () => {
    const [all] = deals.views;
    assert.equal(all?.type, "table");
    assert.equal(all?.typeState, "available");
    assert.equal(all?.personal, false);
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
    await createAttribute(fixture.workspace, {
      config: {},
      label: "Notes",
      object: "deals",
      type: "long_text",
    });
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
    await createObject(fixture.workspace, {
      icon: "box",
      labelPlural: "Projects",
      labelSingular: "Project",
    });
    await assert.rejects(
      createView(fixture.workspace, {
        name: "Board",
        object: "projects",
        options: { groupBy: "name" },
        personal: false,
        type: BOARD,
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.startsWith("Projects has no Select field"),
    );
    await assert.rejects(
      make({ name: "Gantt", type: "acme/gantt" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message.includes("table, kanban/board"),
    );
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
    await createObject(fixture.workspace, {
      icon: "box",
      labelPlural: "Tasks",
      labelSingular: "Task",
    });
    await createAttribute(fixture.workspace, {
      config: { options: [{ color: "gray", label: "Open", value: "open" }] },
      label: "Status",
      object: "tasks",
      type: "select",
    });
    const { view } = await createView(fixture.workspace, {
      name: "Board",
      object: "tasks",
      options: { groupBy: "status", hideEmptyGroups: true },
      personal: false,
      type: BOARD,
    });
    await deleteAttribute(fixture.workspace, { attribute: "status", object: "tasks" });
    const tasks = await getObject(fixture.workspace, "tasks");
    assert.deepEqual(viewNamed(tasks, "Board").config.options[BOARD], {
      hiddenGroups: [],
      hideEmptyGroups: true,
    });
    const renamed = await updateView(fixture.workspace, {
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
      const renamed = await updateView(fixture.workspace, {
        name: "Renamed while off",
        object: "deals",
        view: board.id,
      });
      assert.equal(renamed.view.typeState, "plugin_off");
      const described = await describeWorkspace(fixture.workspace, { object: "deals" });
      assert.deepEqual(
        described.viewTypes.map((viewType) => viewType.type),
        ["table"],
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
  });

  test("a view of a type no plugin declares reads as unknown", async () => {
    const [row] = await db
      .insert(viewTable)
      .values({
        config: emptyViewConfig(),
        name: "Gantt",
        objectId: deals.object.id,
        organizationId: fixture.organizationId,
        type: "acme/gantt",
      })
      .returning();
    assert.ok(row);
    const schema = await getObject(fixture.workspace, "deals");
    assert.equal(viewNamed(schema, "Gantt").typeState, "unknown");
    await deleteView(fixture.workspace, { object: "deals", view: row.id });
  });

  test("the order applies to everyone; another member's personal view keeps its place", async () => {
    const { view: second } = await make({ name: "Second" });
    const { view: theirs } = await createView(member(), {
      name: "Mia's",
      object: "deals",
      personal: true,
      type: "table",
    });
    const shown = await getObject(fixture.workspace, "deals");
    const ids = shown.views.map((view) => view.id);
    assert.equal(ids.includes(theirs.id), false, "the owner doesn't see Mia's view");
    await reorderViews(fixture.workspace, { object: "deals", views: ids.toReversed() });
    const reordered = await getObject(fixture.workspace, "deals");
    assert.deepEqual(
      reordered.views.map((view) => view.id),
      ids.toReversed(),
    );
    const theirsNow = await getObject(member(), "deals");
    assert.equal(theirsNow.views.find((view) => view.id === theirs.id)?.position, theirs.position);
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: ids.slice(1) }),
      listChanged,
    );
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: [...ids, theirs.id] }),
      listChanged,
    );
    await assert.rejects(
      reorderViews(fixture.workspace, { object: "deals", views: [...ids, ids[0] ?? ""] }),
      hasCode("BAD_REQUEST", "Name each view once."),
    );
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
    await deleteView(member(), { object: "deals", view: theirs.id });
  });

  test("reads during reorders list every view, for the owner and for a member", async () => {
    const { view: second } = await make({ name: "Turning" });
    const { view: theirs } = await createView(member(), {
      name: "Mia's turn",
      object: "deals",
      personal: true,
      type: "table",
    });
    const { views: ownerViews } = await getObject(fixture.workspace, "deals");
    const { views: memberViews } = await getObject(member(), "deals");
    const order = ownerViews.map(({ id }) => id);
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
      keepsReading(fixture.workspace, ownerViews.length),
      keepsReading(member(), memberViews.length),
    ]);
    await deleteView(fixture.workspace, { object: "deals", view: second.id });
    await deleteView(member(), { object: "deals", view: theirs.id });
  });

  test("a personal view is its owner's alone", async () => {
    const { view } = await make({ name: "Owen's", personal: true });
    assert.equal(view.personal, true);
    const theirs = await getObject(member(), "deals");
    assert.equal(
      theirs.views.some((candidate) => candidate.id === view.id),
      false,
    );
    const described = await describeWorkspace(member(), {});
    assert.equal(
      described.objects.some((object) =>
        object.views.some((candidate) => candidate.id === view.id),
      ),
      false,
    );
    await assert.rejects(
      listRecords(member(), { object: "deals", viewId: view.id }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      updateView(member(), { name: "Mine now", object: "deals", view: view.id }),
      hasCode("NOT_FOUND"),
    );
    // A key the owner made acts for them, and sees their views.
    const key = apiKeyWorkspace(fixture.organizationId, ["schema:read", "records:read"]);
    const asKey = await getObject({ ...key, userId: fixture.userId }, "deals");
    assert.equal(
      asKey.views.some((candidate) => candidate.id === view.id),
      true,
    );
    const ownerDescribed = await describeWorkspace(fixture.workspace, { object: "deals" });
    assert.equal(
      ownerDescribed.objects[0]?.views.find((candidate) => candidate.id === view.id)?.personal,
      true,
    );
    // Shared again, everyone sees it.
    await updateView(fixture.workspace, { object: "deals", personal: false, view: view.id });
    const shared = await getObject(member(), "deals");
    assert.equal(
      shared.views.some((candidate) => candidate.id === view.id),
      true,
    );
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("an object keeps a view everyone sees", async () => {
    const schema = await getObject(fixture.workspace, "companies");
    const shared = schema.views.filter((view) => !view.personal);
    assert.equal(shared.length, 1);
    const [only] = shared;
    assert.ok(only);
    await assert.rejects(
      deleteView(fixture.workspace, { object: "companies", view: only.id }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.includes("last shared view"),
    );
    await assert.rejects(
      updateView(fixture.workspace, { object: "companies", personal: true, view: only.id }),
      (error: Error) => hasCode("BAD_REQUEST")(error) && error.message.includes("everyone sees"),
    );
  });

  test("an update keeps what another write changed while it waited for the row", async () => {
    const { view } = await make({ name: "Racing config" });
    const sorts = [{ attributeId: attributeId(deals, "amount"), direction: "desc" as const }];
    await updateOverHeldRow(view.id, { config: { ...emptyViewConfig(), rowHeight: "tall" } }, () =>
      updateView(fixture.workspace, { config: { sorts }, object: "deals", view: view.id }),
    );
    const { config } = viewNamed(await getObject(fixture.workspace, "deals"), "Racing config");
    assert.equal(config.rowHeight, "tall");
    assert.deepEqual(config.sorts, sorts);
  });

  test("a rename doesn't share a view made personal while it waited for the row", async () => {
    const { view } = await make({ name: "Racing owner" });
    await updateOverHeldRow(view.id, { ownerUserId: fixture.workspace.userId }, () =>
      updateView(fixture.workspace, { name: "Renamed", object: "deals", view: view.id }),
    );
    const [stored] = await db.select().from(viewTable).where(eq(viewTable.id, view.id));
    assert.equal(stored?.name, "Renamed");
    assert.equal(stored?.ownerUserId, fixture.workspace.userId);
  });

  test("shared views made personal at once take their locks in one order", async () => {
    const [{ view: first }, { view: second }] = await Promise.all([
      make({ name: "Racing first" }),
      make({ name: "Racing second" }),
    ]);
    for (let round = 0; round < 10; round += 1) {
      await Promise.all([setPersonal(first.id, true), setPersonal(second.id, true)]);
      await Promise.all([setPersonal(first.id, false), setPersonal(second.id, false)]);
    }
  });

  test("a reorder and a view's sharing at once take their locks in one order", async () => {
    const { held, objectId, personal, shared } = await objectOfThreeViews("Locks", "Lock");

    const { reordering, sharing } = await db.transaction(async (tx) => {
      const holder = await holdRow(tx, held.id);
      const update = updateView(fixture.workspace, {
        object: objectId,
        personal: false,
        view: personal.id,
      });
      const updater = await waiterOn(holder);
      const reorder = reorderViews(fixture.workspace, {
        object: objectId,
        views: [held.id, shared.id, personal.id],
      });
      await waiterOn(updater);
      return { reordering: reorder, sharing: update };
    });
    await Promise.all([reordering, sharing]);

    const { views } = await getObject(fixture.workspace, objectId);
    assert.deepEqual(
      views.map(({ id, personal: mine }) => [id, mine]),
      [
        [held.id, false],
        [shared.id, false],
        [personal.id, false],
      ],
    );
  });

  test("writers that listed the shared views either side of a sharing don't deadlock", async () => {
    const { held, objectId, personal, shared } = await objectOfThreeViews("Lists", "List");

    // The reorder lists the shared views before the personal one joins them, then waits for
    // `held` with `shared` locked. The update's list has the personal view, first by id: it locks
    // that and waits for `shared`, and the reorder, let go, comes for the personal view.
    const { reordering, unsharing } = await db.transaction(async (last) => {
      const lastHolder = await holdRow(last, held.id);
      const reorder = await db.transaction(async (first) => {
        const firstHolder = await holdRow(first, shared.id);
        const started = reorderViews(fixture.workspace, {
          object: objectId,
          views: [held.id, shared.id, personal.id],
        });
        await waiterOn(firstHolder);
        await first
          .update(viewTable)
          .set({ ownerUserId: null })
          .where(eq(viewTable.id, personal.id));
        return { started };
      });
      const reorderer = await waiterOn(lastHolder);
      const update = updateView(fixture.workspace, {
        object: objectId,
        personal: true,
        view: personal.id,
      });
      await waiterOn(reorderer);
      return { reordering: reorder.started, unsharing: update };
    });
    await Promise.all([reordering, unsharing]);

    const { views } = await getObject(fixture.workspace, objectId);
    assert.deepEqual(
      views.map(({ id, personal: mine }) => [id, mine]),
      [
        [held.id, false],
        [shared.id, false],
        [personal.id, true],
      ],
    );
  });

  test("a reorder and its object's deletion don't deadlock", async () => {
    const { held, objectId, personal, shared } = await objectOfThreeViews("Endings", "Ending");

    const { deleting, reordering } = await db.transaction(async (tx) => {
      const holder = await holdRow(tx, held.id);
      const reorder = reorderViews(fixture.workspace, {
        object: objectId,
        views: [held.id, shared.id, personal.id],
      });
      const reorderer = await waiterOn(holder);
      const deletion = deleteObject(fixture.workspace, objectId);
      await waiterOn(reorderer);
      return { deleting: deletion, reordering: reorder };
    });
    await Promise.all([deleting, reordering]);

    const rows = await db.select().from(viewTable).where(eq(viewTable.objectId, objectId));
    assert.deepEqual(rows, []);
  });

  test("privacy changes and reorders in a storm don't deadlock", async () => {
    const { held, objectId, personal, shared } = await objectOfThreeViews("Storms", "Storm");
    const second = viewRow(objectId, viewIdAt("1fffffff"), 3, null);
    const third = viewRow(objectId, viewIdAt("3fffffff"), 4, null);
    await db.insert(viewTable).values([second, third]);
    const flipping = [personal.id, second.id, third.id];
    const order = [held.id, shared.id, ...flipping];

    const flips = async (id: string) => {
      for (let round = 0; round < STORM_ROUNDS; round += 1) {
        await updateView(fixture.workspace, {
          object: objectId,
          personal: round % 2 === 1,
          view: id,
        });
      }
    };
    const reorders = async (offset: number) => {
      for (let round = 0; round < STORM_ROUNDS; round += 1) {
        const turn = (round + offset) % order.length;
        await reorderViews(fixture.workspace, {
          object: objectId,
          views: [...order.slice(turn), ...order.slice(0, turn)],
        });
      }
    };

    const outcomes = await Promise.allSettled([...flipping.map(flips), reorders(0), reorders(2)]);
    assert.deepEqual(
      outcomes.flatMap((outcome) => (outcome.status === "rejected" ? [outcome.reason] : [])),
      [],
    );
  });

  test("a reorder and its person's removal don't deadlock", async () => {
    const leaving = await addMember(fixture.organizationId, "member", "Rae");
    const rae = createWorkspaceContext({
      actor: { id: leaving, name: "Rae", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaving,
    });
    const schema = await createObject(fixture.workspace, {
      icon: "box",
      labelPlural: "Exits",
      labelSingular: "Exit",
    });
    const [made] = schema.views;
    assert.ok(made, "an object starts with a view");
    const objectId = schema.object.id;
    const first = viewRow(objectId, viewIdAt("00000000"), 1, leaving);
    const last = viewRow(objectId, viewIdAt("ffffffff"), 2, leaving);
    await db.insert(viewTable).values([first, last]);
    const theirMembership = and(
      eq(memberTable.organizationId, fixture.organizationId),
      eq(memberTable.userId, leaving),
    );

    // A removal's locks, by hand: its cascade walks `view_owner_idx`, and the reorder's plan may
    // walk `view_pkey`, so their orders differ. Here they do on any plan: `first` is first by id
    // and in the table, for the reorder, and the removal comes for it last.
    const { reordering } = await db.transaction(async (tx) => {
      await tx
        .select({ id: memberTable.id })
        .from(memberTable)
        .where(theirMembership)
        .for("update");
      const holder = await holdRow(tx, last.id);
      const reorder = timed(
        reorderViews(rae, { object: objectId, views: [first.id, last.id, made.id] }),
      );
      await waiterOn(holder);
      await holdRow(tx, first.id);
      await tx.delete(memberTable).where(theirMembership);
      return { reordering: reorder };
    });
    const { error } = await reordering;
    assert.ok(error && listChanged(error), `refused, not: ${error?.message}`);

    const rows = await db.select().from(viewTable).where(eq(viewTable.objectId, objectId));
    assert.deepEqual(
      rows.map(({ id }) => id),
      [made.id],
    );
  });

  test("a view made personal and its workspace's deletion don't deadlock", async () => {
    const doomed = await createTestWorkspace("Dee");
    try {
      await bootstrapTestWorkspace(doomed.organizationId);
      const { view } = await createView(doomed.workspace, {
        name: "Going",
        object: "deals",
        personal: false,
        type: "table",
      });

      // The update has the object when the deletion comes. Let go, it writes its owner, whose
      // foreign key needs the member the deletion's cascade reaches before the objects.
      const { deleting, unsharing } = await db.transaction(async (tx) => {
        const holder = await holdRow(tx, view.id);
        const update = updateView(doomed.workspace, {
          object: "deals",
          personal: true,
          view: view.id,
        });
        const updater = await waiterOn(holder);
        const deletion = deleteWorkspace(doomed.workspace, "Dee's workspace");
        await waiterOn(updater);
        return { deleting: deletion, unsharing: update };
      });
      await Promise.all([deleting, unsharing]);

      const rows = await db
        .select()
        .from(organization)
        .where(eq(organization.id, doomed.organizationId));
      assert.deepEqual(rows, []);
    } finally {
      await doomed.remove();
    }
  });

  test("a privacy change doesn't wait for a team change", async () => {
    const { view } = await make({ name: "Unhurried" });
    await db.transaction(async (tx) => {
      await tx
        .select({ id: organization.id })
        .from(organization)
        .where(eq(organization.id, fixture.organizationId))
        .for("no key update");
      await setPersonal(view.id, true);
    });
    await deleteView(fixture.workspace, { object: "deals", view: view.id });
  });

  test("a delete decides on the view as it stands once it holds the object", async () => {
    const schema = await createObject(fixture.workspace, {
      icon: "box",
      labelPlural: "Swaps",
      labelSingular: "Swap",
    });
    const [only] = schema.views;
    assert.ok(only, "an object starts with a view");
    const objectId = schema.object.id;
    const owner = fixture.workspace.userId;
    const swapped = viewRow(objectId, viewIdAt("7fffffff"), 1, owner);
    await db.insert(viewTable).values(swapped);

    // Two privacy changes in one: the view the delete read as personal is now the only shared one.
    const { deleting } = await db.transaction(async (tx) => {
      await tx
        .select({ id: crmObject.id })
        .from(crmObject)
        .where(eq(crmObject.id, objectId))
        .for("no key update");
      const holder = await holdRow(tx, swapped.id);
      const deletion = timed(deleteView(fixture.workspace, { object: objectId, view: swapped.id }));
      await waiterOn(holder);
      await tx.update(viewTable).set({ ownerUserId: null }).where(eq(viewTable.id, swapped.id));
      await tx.update(viewTable).set({ ownerUserId: owner }).where(eq(viewTable.id, only.id));
      return { deleting: deletion };
    });
    const { error } = await deleting;
    assert.ok(
      error && hasCode("BAD_REQUEST")(error) && error.message.includes("last shared view"),
      `refused, not: ${error?.message}`,
    );

    const { views } = await getObject(member(), objectId);
    assert.deepEqual(
      views.map(({ id }) => id),
      [swapped.id],
    );
  });

  test("a reorder checks the views as they stand once it holds them", async () => {
    const { view: leaving } = await make({ name: "Racing away" });
    const { views } = await getObject(fixture.workspace, "deals");
    const { reordering } = await db.transaction(async (tx) => {
      const holder = await holdRow(tx, leaving.id);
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

  test("removing a member removes their personal views", async () => {
    const leaving = await addMember(fixture.organizationId, "member", "Lee");
    const lee = createWorkspaceContext({
      actor: { id: leaving, name: "Lee", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaving,
    });
    const { view } = await createView(lee, {
      name: "Lee's",
      object: "deals",
      personal: true,
      type: "table",
    });
    await removeMember(fixture.workspace, `${leaving}@example.com`);
    const rows = await db.query.view.findMany({ where: { id: view.id } });
    assert.deepEqual(rows, []);
  });
});
