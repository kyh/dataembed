import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { foldFeed } from "@repo/contract/activity/activity-feed";
import { HOME_FEED_SIZE, MAX_UNDO_ENTRIES } from "@repo/contract/activity/activity-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { reorderFields, updateField } from "../field/fields.ts";
import { listObjects } from "../object/object-list.ts";
import { getObject, reorderObjects, updateObject } from "../object/objects.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { getRecord } from "../record/record-reads.ts";
import { createRecords, deleteRecords, updateRecords } from "../record/record-writes.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { createRecord, recordTimeline } from "../testing/records.ts";
import { sourceAdmin } from "../testing/source-database.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  addSalesColumn,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  dropSalesColumn,
  salesField,
  salesSchemaOf,
  testKeyWorkspace,
} from "../testing/workspace.fixture.ts";
import { createView, deleteView, saveViewForEveryone } from "../view/views.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { getWorkspaceSummary } from "../workspace/workspaces.ts";
import {
  addNote,
  clearOldActivityValues,
  listActivity,
  listFeed,
  undoActivity,
} from "./activity.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("activity", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";
  let nameId = "";
  let domainId = "";

  const member = () =>
    sessionWorkspace({ id: memberId, name: "Mia" }, fixture.workspaceId, "member");

  const company = async (name: string) => {
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { name },
    });

    return record;
  };

  const nameOf = async (recordId: string) => {
    const { record } = await getRecord(fixture.workspace, { object: "companies", recordId });

    return record.values[nameId];
  };

  const rename = async (workspace: ReturnType<typeof member>, recordId: string, name: string) => {
    const { activityIds } = await updateRecords(workspace, {
      object: "companies",
      records: [{ recordId, values: { name } }],
    });

    const [entryId] = activityIds;
    assert.ok(entryId !== undefined && entryId !== "", "the edit logged its entry");

    return entryId;
  };

  const renameElsewhere = async (recordId: string, name: string) => {
    await sourceAdmin().unsafe(
      `UPDATE "${salesSchemaOf(fixture.workspaceId)}".companies SET name = $1 WHERE id = $2`,
      [name, recordId],
    );
  };

  const entryOf = async (recordId: string, id: string) => {
    const { entries } = await listActivity(fixture.workspace, {
      limit: 50,
      object: "companies",
      recordId,
    });

    const found = entries.find((entry) => entry.id === id);
    assert.ok(found, `entry ${id}`);

    return found;
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesDemo(fixture.workspaceId);
    memberId = await addMember(fixture.workspaceId, "member", "Mia");

    const [name, domain] = await Promise.all([
      salesField(fixture.workspaceId, "companies", "name"),
      salesField(fixture.workspaceId, "companies", "domain"),
    ]);

    nameId = name.id;
    domainId = domain.id;
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the summary counts what the workspace holds, with the acted-for person's role", async () => {
    const key = testKeyWorkspace(fixture, "write");
    const summary = await getWorkspaceSummary(key);
    assert.equal(summary.workspace.role, "owner");
    assert.equal(summary.objectCount, 3);
    assert.equal(summary.ownDataSourceCount, 1, "the Sales tables were connected, not a demo");

    const optional = [...getPluginRegistry().plugins.values()].filter(
      ({ manifest }) => manifest.tier !== "core",
    );

    assert.equal(summary.optionalPluginsOn, optional.length, "nobody turned one off");
    assert.equal("activity" in summary, false, "the activity is its own read");
  });

  test("the feed lists entries newest first, narrowed by object, record and kind, a page at a time", async () => {
    const record = await company("Activity Co");
    await addNote(fixture.workspace, {
      message: "Met them today.",
      object: "companies",
      recordId: record.id,
    });
    const { entries } = await listActivity(fixture.workspace, { limit: 50 });
    assert.deepEqual(
      entries.slice(0, 2).map((entry) => [entry.kind, entry.recordId, entry.objectLabel]),
      [
        ["note_added", record.id, "Company"],
        ["record_created", record.id, "Company"],
      ],
    );
    assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);

    const notes = await listActivity(fixture.workspace, { kinds: ["note_added"], limit: 50 });
    assert.ok(notes.entries.length > 0);
    assert.ok(notes.entries.every((entry) => entry.kind === "note_added"));

    const first = await listActivity(fixture.workspace, {
      limit: 1,
      object: "companies",
      recordId: record.id,
    });

    assert.deepEqual(
      first.entries.map((entry) => entry.kind),
      ["note_added"],
    );
    assert.ok(first.nextCursor !== null && first.nextCursor !== "");

    const second = await listActivity(fixture.workspace, {
      cursor: first.nextCursor,
      limit: 1,
      object: "companies",
      recordId: record.id,
    });

    assert.deepEqual(
      second.entries.map((entry) => entry.kind),
      ["record_created"],
    );
    assert.equal(second.nextCursor, null);

    await assert.rejects(
      listActivity(fixture.workspace, { limit: 5, recordId: record.id }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      listActivity(fixture.workspace, { limit: 5, object: "nothing_here" }),
      hasCode("NOT_FOUND"),
    );
  });

  test("an undo puts an edit's values back, once; undoing the undo redoes it", async () => {
    const record = await company("Before");
    const edited = await rename(fixture.workspace, record.id, "After");
    const fresh = await entryOf(record.id, edited);
    assert.deepEqual(fresh.undo, { state: "undoable" });

    const { activityIds } = await undoActivity(fixture.workspace, { activityIds: [edited] });
    const [undone] = activityIds;
    assert.ok(undone !== undefined && undone !== "");
    assert.equal(await nameOf(record.id), "Before");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [edited] }),
      hasCode("CONFLICT", /^Can't undo: .+ undid it already\.$/u),
    );
    const other = await company("Other");
    const otherEdited = await rename(fixture.workspace, other.id, "Other after");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [otherEdited, edited] }),
      (error: Error) =>
        hasCode("CONFLICT")(error) && error.message.startsWith(`Can't undo ${edited}: `),
      "among several, the refusal names the entry",
    );
    const original = await entryOf(record.id, edited);
    assert.ok(original.undo.state === "undone");
    assert.equal(original.undo.by.id, undone);
    const undoEntry = await entryOf(record.id, undone);
    assert.equal(undoEntry.revertsActivityId, edited);

    await undoActivity(fixture.workspace, { activityIds: [undone] });
    assert.equal(await nameOf(record.id), "After");
  });

  test("a value changed since is CONFLICT naming its field, and nothing is undone", async () => {
    const record = await company("Origin");

    const { activityIds } = await updateRecords(fixture.workspace, {
      object: "companies",
      records: [{ recordId: record.id, values: { domain: "origin.example", name: "Edited" } }],
    });

    const [edited = ""] = activityIds;
    await renameElsewhere(record.id, "Elsewhere");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [edited] }),
      hasCode("CONFLICT", /^Name: changed since: it holds "Elsewhere" now\.$/u),
    );

    const { record: kept } = await getRecord(fixture.workspace, {
      object: "companies",
      recordId: record.id,
    });

    assert.equal(kept.values[domainId], "origin.example", "the other field stays as edited");
  });

  test("a bulk edit is undone all or none", async () => {
    const [first, second] = [await company("One"), await company("Two")];

    const { activityIds } = await updateRecords(fixture.workspace, {
      object: "companies",
      records: [
        { recordId: first.id, values: { name: "One edited" } },
        { recordId: second.id, values: { name: "Two edited" } },
      ],
    });

    assert.equal(activityIds.length, 2);
    await renameElsewhere(second.id, "Two elsewhere");
    await assert.rejects(undoActivity(fixture.workspace, { activityIds }), hasCode("CONFLICT"));
    assert.equal(await nameOf(first.id), "One edited");

    await renameElsewhere(second.id, "Two edited");
    const undone = await undoActivity(fixture.workspace, { activityIds });
    assert.equal(undone.activityIds.length, 2);
    assert.deepEqual([await nameOf(first.id), await nameOf(second.id)], ["One", "Two"]);
  });

  test("an edit of numbers, times, days, JSON and lists is undone by value", async () => {
    const columns = {
      amount: "numeric(10,2)",
      founded: "date",
      labels: "text[]",
      met_at: "timestamptz",
      profile: "jsonb",
    };

    const fields = new Map<string, string>();

    await runInOrder(Object.entries(columns), async ([column, type]) => {
      const field = await addSalesColumn(fixture.workspaceId, "companies", `${column} ${type}`);
      fields.set(column, field.id);
    });

    try {
      const record = await company("Typed");
      await updateRecords(fixture.workspace, {
        object: "companies",
        records: [
          {
            recordId: record.id,
            values: {
              amount: 1200.5,
              founded: "2020-01-31",
              labels: ["vip"],
              met_at: "2024-03-09T12:00:00.000+02:00",
              profile: { seats: 5, tier: "gold" },
            },
          },
        ],
      });

      const { activityIds } = await updateRecords(fixture.workspace, {
        object: "companies",
        records: [
          {
            recordId: record.id,
            values: {
              amount: 99.99,
              founded: "2021-06-01",
              labels: ["vip", "hot lead"],
              met_at: "2024-03-10T08:30:00Z",
              profile: { tier: "silver" },
            },
          },
        ],
      });

      await undoActivity(fixture.workspace, { activityIds });

      const { record: undone } = await getRecord(fixture.workspace, {
        object: "companies",
        recordId: record.id,
      });

      assert.deepEqual(
        Object.fromEntries([...fields].map(([column, id]) => [column, undone.values[id]])),
        {
          amount: 1200.5,
          founded: "2020-01-31",
          labels: ["vip"],
          met_at: "2024-03-09T10:00:00Z",
          profile: { seats: 5, tier: "gold" },
        },
      );
    } finally {
      await runInOrder(Object.keys(columns), async (column) => {
        await dropSalesColumn(fixture.workspaceId, "companies", column);
      });
    }
  });

  test(`a bulk edit of ${MAX_UNDO_ENTRIES} records is undone in one call`, async () => {
    const starts = Array.from(
      { length: Math.ceil(MAX_UNDO_ENTRIES / MAX_CREATE_RECORDS) },
      (_, batch) => batch * MAX_CREATE_RECORDS,
    );

    const created = await runInOrder(
      starts,
      async (from) =>
        await createRecords(fixture.workspace, {
          object: "companies",
          records: Array.from({ length: MAX_CREATE_RECORDS }, (_, index) => ({
            values: { name: `Bulk ${from + index}` },
          })),
        }),
    );

    const records = created.flatMap((batch) => batch.records);

    const { activityIds } = await updateRecords(fixture.workspace, {
      object: "companies",
      records: records.map((record) => ({
        recordId: record.id,
        values: { domain: "bulk.example" },
      })),
    });

    assert.equal(activityIds.length, MAX_UNDO_ENTRIES);
    const undone = await undoActivity(fixture.workspace, { activityIds });
    assert.equal(undone.activityIds.length, MAX_UNDO_ENTRIES);
    const [first, last] = [records.at(0), records.at(-1)];
    assert.ok(first && last);

    await runInOrder([first, last], async (record) => {
      const { record: read } = await getRecord(fixture.workspace, {
        object: "companies",
        recordId: record.id,
      });

      assert.equal(read.values[domainId], null);
    });

    await deleteRecords(fixture.workspace, {
      object: "companies",
      recordIds: records.map((record) => record.id),
    });
  });

  test("people undo their own edits; owners and admins anyone's; a read key nothing", async () => {
    const record = await company("Shared");
    const owners = await rename(fixture.workspace, record.id, "By the owner");
    await assert.rejects(
      undoActivity(member(), { activityIds: [owners] }),
      hasCode("FORBIDDEN", /^Can't undo: Only the person who made it/u),
    );
    const membersFeed = await listActivity(member(), { limit: 50 });
    const ownersEntry = membersFeed.entries.find((entry) => entry.id === owners);
    assert.ok(ownersEntry?.undo.state === "refused");
    assert.equal(ownersEntry.undo.code, "forbidden");
    const members = await rename(member(), record.id, "By the member");
    await undoActivity(member(), { activityIds: [members] });
    assert.equal(await nameOf(record.id), "By the owner");
    await assert.rejects(
      undoActivity(testKeyWorkspace(fixture, "read"), { activityIds: [owners] }),
      hasCode("FORBIDDEN"),
    );
    const again = await rename(member(), record.id, "By the member again");
    await undoActivity(fixture.workspace, { activityIds: [again] });
    assert.equal(await nameOf(record.id), "By the owner");
  });

  test("creates, deletes and notes aren't undone; an edit of a deleted record is NOT_FOUND", async () => {
    const created = await createRecord(fixture.workspace, {
      object: "companies",
      values: { name: "Short-lived" },
    });

    const [createdEntry = ""] = created.activityIds;
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [createdEntry] }),
      hasCode("BAD_REQUEST", /A created record isn't undone/u),
    );

    const { entry: note } = await addNote(fixture.workspace, {
      message: "Noted.",
      object: "companies",
      recordId: created.record.id,
    });

    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [note.id] }),
      hasCode("BAD_REQUEST", /A note isn't a change to undo/u),
    );
    const edited = await rename(fixture.workspace, created.record.id, "Shorter-lived");

    const deleted = await deleteRecords(fixture.workspace, {
      object: "companies",
      recordIds: [created.record.id],
    });

    const [deletedEntry = ""] = deleted.activityIds;
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [deletedEntry] }),
      hasCode("BAD_REQUEST", /A deleted record can't be brought back/u),
    );
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [edited] }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [randomUUID()] }),
      hasCode("NOT_FOUND"),
    );
  });

  test("record and view changes are undone in separate calls", async () => {
    const record = await company("Mixed");
    const edited = await rename(fixture.workspace, record.id, "Mixed up");

    const {
      views: [table],
    } = await getObject(fixture.workspace, "companies");

    assert.ok(table);

    const renamed = await saveViewForEveryone(fixture.workspace, {
      name: "Renamed",
      object: "companies",
      view: table.id,
    });

    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [edited, ...renamed.activityIds] }),
      hasCode("BAD_REQUEST", /separate calls/u),
    );
    await undoActivity(fixture.workspace, { activityIds: renamed.activityIds });
  });

  test("values older than the kept days are cleared, and their entries no longer undo", async () => {
    const record = await company("Old");
    const old = await rename(fixture.workspace, record.id, "Older");
    const recent = await rename(fixture.workspace, record.id, "Oldest");

    const { entries } = await listActivity(fixture.workspace, {
      kinds: ["record_created"],
      limit: 1,
      object: "companies",
      recordId: record.id,
    });

    const [created] = entries;
    assert.ok(created);
    await db
      .update(activity)
      .set({ createdAt: new Date(Date.now() - 91 * DAY_MS) })
      .where(inArray(activity.id, [old, created.id]));
    assert.equal(await clearOldActivityValues(0), 0, "a run out of time clears nothing");
    assert.ok((await clearOldActivityValues()) >= 1);
    const cleared = await entryOf(record.id, old);
    assert.ok(cleared.kind === "record_updated" && cleared.cleared === true);
    assert.deepEqual(cleared.changes, [{ fieldId: nameId }]);
    assert.ok(cleared.undo.state === "refused");
    assert.equal(cleared.undo.code, "cleared");
    const clearedCreate = await entryOf(record.id, created.id);
    assert.ok(clearedCreate.kind === "record_created" && clearedCreate.cleared === true);
    assert.ok(clearedCreate.undo.state === "refused");
    assert.equal(clearedCreate.undo.code, "final", "a create stays final once cleared");
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [old] }),
      hasCode("BAD_REQUEST", /cleared/u),
    );

    const kept = await recordTimeline(fixture.workspace, {
      limit: 5,
      object: "companies",
      recordId: record.id,
    });

    assert.deepEqual(kept.find((entry) => entry.id === recent)?.changes, [
      { after: "Oldest", fieldId: nameId, before: "Older" },
    ]);
  });

  test("old layer settings and a deleted view's layers are cleared too", async () => {
    const { view } = await createView(fixture.workspace, {
      name: "Acme only",
      object: "companies",
      type: "table",
    });

    const filtered = await saveViewForEveryone(fixture.workspace, {
      config: {
        filter: { conditions: [{ field: nameId, operator: "iLike", value: "Acme" }] },
      },
      object: "companies",
      view: view.id,
    });

    const deleted = await deleteView(fixture.workspace, { object: "companies", view: view.id });
    const old = [...filtered.activityIds, ...deleted.activityIds];
    await db
      .update(activity)
      .set({ createdAt: new Date(Date.now() - 91 * DAY_MS) })
      .where(inArray(activity.id, old));
    assert.ok((await clearOldActivityValues()) >= old.length);

    const { entries } = await listActivity(fixture.workspace, {
      kinds: ["layer_updated", "view_deleted"],
      limit: 50,
    });

    const cleared = entries.filter((entry) => old.includes(entry.id));
    assert.deepEqual(cleared.map((entry) => entry.kind).toSorted(), [
      "layer_updated",
      "view_deleted",
    ]);

    for (const entry of cleared) {
      assert.ok(entry.undo.state === "refused", entry.kind);
      assert.equal(entry.undo.code, "cleared", entry.kind);
      assert.ok("cleared" in entry && entry.cleared === true, entry.kind);
      assert.ok(!("before" in entry) && !("after" in entry) && !("layers" in entry), entry.kind);

      if (entry.kind === "view_deleted") {
        assert.equal(entry.view.name, "Acme only");
      }
    }

    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: deleted.activityIds }),
      hasCode("BAD_REQUEST", /cleared/u),
    );
  });

  const domainNow = async () => {
    const { fields } = await getObject(fixture.workspace, "companies");
    const domain = fields.find((row) => row.id === domainId);
    assert.ok(domain);

    return domain;
  };

  test("a field's and an object's settings are logged and undone, guarded by what they wrote", async () => {
    const original = await getObject(fixture.workspace, "companies");
    const { label } = await domainNow();

    const renamed = await updateField(fixture.workspace, {
      field: domainId,
      label: "Website",
      object: "companies",
    });

    assert.equal(renamed.activityIds.length, 1);

    const unchanged = await updateField(fixture.workspace, {
      field: domainId,
      label: "Website",
      object: "companies",
    });

    assert.deepEqual(unchanged.activityIds, [], "a write that changes nothing logs nothing");

    const { entries } = await listActivity(fixture.workspace, {
      kinds: ["field_updated"],
      limit: 5,
    });

    const [logged] = entries;
    assert.ok(logged?.kind === "field_updated");
    assert.deepEqual(
      [logged.name, logged.before, logged.after, logged.undo.state],
      ["Website", { label }, { label: "Website" }, "undoable"],
    );
    const undone = await undoActivity(fixture.workspace, { activityIds: renamed.activityIds });
    const back = await domainNow();
    assert.equal(back.label, label);
    const redone = await undoActivity(fixture.workspace, { activityIds: undone.activityIds });

    const twice = await updateField(fixture.workspace, {
      field: domainId,
      label: "Site",
      object: "companies",
    });

    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: redone.activityIds }),
      hasCode("CONFLICT", /changed again since/u),
    );
    await undoActivity(fixture.workspace, { activityIds: twice.activityIds });
    await updateField(fixture.workspace, { field: domainId, label, object: "companies" });

    const object = await updateObject(fixture.workspace, {
      icon: "landmark",
      labelPlural: "Accounts",
      object: "companies",
    });

    assert.equal(object.activityIds.length, 1);
    await undoActivity(fixture.workspace, { activityIds: object.activityIds });
    const restored = await getObject(fixture.workspace, "companies");
    assert.deepEqual(
      [restored.object.labelPlural, restored.object.icon],
      [original.object.labelPlural, original.object.icon],
    );
  });

  test("a member undoes their own hiding of a table, as their own field changes", async () => {
    const hidden = await updateObject(member(), { hidden: true, object: "companies" });
    await undoActivity(member(), { activityIds: hidden.activityIds });
    const shown = await getObject(fixture.workspace, "companies");
    assert.equal(shown.object.hidden, false);

    const members = await updateField(member(), {
      field: domainId,
      description: "Where they are online",
      object: "companies",
    });

    await undoActivity(member(), { activityIds: members.activityIds });
    const described = await domainNow();
    assert.equal(described.description, null);
  });

  test("a reorder is one entry: its undo puts the whole order back, all or none", async () => {
    const fieldOrder = async () => {
      const { fields } = await getObject(fixture.workspace, "companies");

      return fields.map((row) => row.id);
    };

    const was = await fieldOrder();

    const moved = await reorderFields(fixture.workspace, {
      fields: was.toReversed(),
      object: "companies",
    });

    assert.equal(moved.activityIds.length, 1);
    assert.deepEqual(await fieldOrder(), was.toReversed());
    const undone = await undoActivity(fixture.workspace, { activityIds: moved.activityIds });
    assert.deepEqual(await fieldOrder(), was);
    await undoActivity(fixture.workspace, { activityIds: undone.activityIds });
    assert.deepEqual(await fieldOrder(), was.toReversed(), "undoing the undo redoes it");

    const objectOrder = async () => {
      const { objects } = await listObjects(fixture.workspace);

      return objects.map((row) => row.slug);
    };

    const slugs = await objectOrder();
    assert.ok(slugs.length > 1);
    const objectsMoved = await reorderObjects(fixture.workspace, { objects: slugs.toReversed() });
    assert.equal(objectsMoved.activityIds.length, 1);
    await reorderObjects(fixture.workspace, { objects: slugs });
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: objectsMoved.activityIds }),
      hasCode("CONFLICT"),
    );
    assert.deepEqual(await objectOrder(), slugs);
    await reorderFields(fixture.workspace, { fields: was, object: "companies" });
  });

  test("home's feed folds a run of layout changes as it reads, past one read, into whole rows", async () => {
    const { view } = await createView(fixture.workspace, {
      name: "Tuned",
      object: "companies",
      type: "table",
    });

    const RUN = 55;

    await runInOrder(
      Array.from({ length: RUN }, (_, index) => index),
      async (index) =>
        await saveViewForEveryone(fixture.workspace, {
          config: {
            filter: { conditions: [{ field: nameId, operator: "iLike", value: `Acme ${index}` }] },
          },
          object: "companies",
          view: view.id,
        }),
    );

    const { rows } = await listFeed(fixture.workspace);
    const all = await listActivity(fixture.workspace, { limit: 200 });
    const [first] = rows;

    assert.ok(first !== undefined && first.entry.kind === "layer_updated");
    assert.equal(first.count, RUN, "one row for the run, though it took two reads");
    assert.equal(first.entry.id, all.entries[0]?.id, "the row is the run's newest entry");
    assert.ok(rows.length > 1, "the rows after the run are read too");
    assert.deepEqual(
      rows.map((row) => [row.entry.id, row.count]),
      foldFeed(all.entries)
        .slice(0, HOME_FEED_SIZE)
        .map((row) => [row.entry.id, row.count]),
    );
  });
});
