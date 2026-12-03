import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { foldFeed } from "./activity-feed.ts";
import type { ActivityEntry } from "./activity-schema.ts";

type Actor = ActivityEntry["actor"];

const JORDAN: Actor = { id: "user-jordan", kind: "user", name: "Jordan" };
const SAM: Actor = { id: "user-sam", kind: "user", name: "Sam" };
const DEALS_VIEW = "7b0c1a52-3d4e-4f60-8a1b-2c3d4e5f6071";
const BOARD_VIEW = "9d2e3b64-5f60-4172-9c3d-4e5f60718293";
const UNDOABLE: ActivityEntry["undo"] = { state: "undoable" };

let made = 0;

const envelope = (actor: Actor) => {
  made += 1;

  return {
    actor,
    agentSessionId: null,
    createdAt: new Date(Date.UTC(2026, 11, 2, 12, 0, 60 - made)).toISOString(),
    id: `activity-${made}`,
    objectId: null,
    objectLabel: null,
    recordId: null,
    revertsActivityId: null,
    undo: UNDOABLE,
    viewName: "All deals",
  };
};

const viewChange = (actor: Actor, viewId: string, audience: "everyone" | "me" = "me") =>
  ({
    ...envelope(actor),
    audience,
    cleared: true,
    kind: "layer_updated",
    target: { kind: "view", viewId },
  }) satisfies ActivityEntry;

const refused = () =>
  ({
    ...viewChange(SAM, DEALS_VIEW, "everyone"),
    undo: { code: "forbidden", reason: "Only owners and admins.", state: "refused" },
  }) satisfies ActivityEntry;

const created = (actor: Actor) =>
  ({
    ...envelope(actor),
    kind: "view_created",
    name: "Pipeline",
    viewId: BOARD_VIEW,
  }) satisfies ActivityEntry;

const folded = (entries: readonly ActivityEntry[]) =>
  foldFeed(entries).map((row) => [row.entry.id, row.count]);

describe("the home feed", () => {
  test("a run of changes to one view by one person is one row, the newest, with its count", () => {
    const [newest, middle, oldest] = [
      viewChange(JORDAN, DEALS_VIEW),
      viewChange(JORDAN, DEALS_VIEW),
      viewChange(JORDAN, DEALS_VIEW),
    ];

    assert.deepEqual(folded([newest, middle, oldest]), [[newest.id, 3]]);
  });

  test("another view, another person or another audience starts a new row", () => {
    const entries = [
      viewChange(JORDAN, DEALS_VIEW),
      viewChange(JORDAN, BOARD_VIEW),
      viewChange(SAM, BOARD_VIEW),
      viewChange(SAM, BOARD_VIEW, "everyone"),
    ];

    assert.deepEqual(
      folded(entries),
      entries.map(({ id }) => [id, 1]),
    );
  });

  test("anything between two changes keeps them apart, and nothing else is folded", () => {
    const entries = [
      viewChange(JORDAN, DEALS_VIEW),
      created(JORDAN),
      created(JORDAN),
      viewChange(JORDAN, DEALS_VIEW),
    ];

    assert.deepEqual(
      folded(entries),
      entries.map(({ id }) => [id, 1]),
    );
  });

  test("an undone change and an undo stay rows of their own", () => {
    const undone = {
      ...viewChange(JORDAN, DEALS_VIEW),
      undo: {
        by: { actorName: "Jordan", createdAt: "2026-12-02T12:05:00.000Z", id: "activity-undo" },
        state: "undone",
      },
    } satisfies ActivityEntry;

    const entries = [
      { ...viewChange(JORDAN, DEALS_VIEW), revertsActivityId: undone.id },
      undone,
      viewChange(JORDAN, DEALS_VIEW),
    ];

    assert.deepEqual(
      folded(entries),
      entries.map(({ id }) => [id, 1]),
    );
  });

  test("a change the reader may not undo folds like any other", () => {
    const [newest, oldest] = [refused(), refused()];

    assert.deepEqual(folded([newest, oldest]), [[newest.id, 2]]);
  });

  test("a run goes on across two reads, onto the rows read before", () => {
    const [newest, middle, oldest, other] = [
      viewChange(JORDAN, DEALS_VIEW),
      viewChange(JORDAN, DEALS_VIEW),
      viewChange(JORDAN, DEALS_VIEW),
      created(JORDAN),
    ];

    const first = foldFeed([newest, middle]);
    const both = foldFeed([oldest, other], first);

    assert.deepEqual(
      both.map((row) => [row.entry.id, row.count]),
      [
        [newest.id, 3],
        [other.id, 1],
      ],
    );
    assert.deepEqual(
      first.map((row) => row.count),
      [2],
      "the rows passed in are left as they were",
    );
  });

  test("an empty feed has no rows", () => {
    assert.deepEqual(foldFeed([]), []);
  });
});
