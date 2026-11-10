import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { activityBodySchema, activityEntrySchema } from "./activity-schema";

const VIEW = {
  createdBy: null,
  id: "4b6f7a1e-2c3d-4e5f-8a9b-0c1d2e3f4a5b",
  name: "Acme only",
  position: 0,
};

/** What the prune leaves of each kind it clears, as its SQL writes it. */
const PRUNED = [
  {
    changes: [{ after: null, attributeId: "name" }],
    cleared: true,
    kind: "record_created",
  },
  {
    changes: [{ after: null, attributeId: "name", before: null }],
    cleared: true,
    kind: "record_updated",
  },
  {
    after: {},
    audience: "everyone",
    before: {},
    cleared: true,
    kind: "layer_updated",
    target: { kind: "home" },
  },
  { cleared: true, kind: "view_deleted", layers: [], view: VIEW },
];

describe("a stored activity body", () => {
  test("a pruned entry reads as cleared: what it changed, never a value", () => {
    assert.deepEqual(
      PRUNED.map((stored) => activityBodySchema.parse(stored)),
      [
        { changes: [{ attributeId: "name" }], cleared: true, kind: "record_created" },
        { changes: [{ attributeId: "name" }], cleared: true, kind: "record_updated" },
        { audience: "everyone", cleared: true, kind: "layer_updated", target: { kind: "home" } },
        { cleared: true, kind: "view_deleted", view: VIEW },
      ],
    );
  });

  test("cleared beside values loses the values", () => {
    assert.deepEqual(
      activityBodySchema.parse({
        changes: [{ after: "Globex", attributeId: "name", before: "Acme" }],
        cleared: true,
        kind: "record_updated",
      }),
      { changes: [{ attributeId: "name" }], cleared: true, kind: "record_updated" },
    );
  });

  test("a kept entry reads kept, with no cleared key", () => {
    const kept = activityBodySchema.parse({
      changes: [{ after: "Globex", attributeId: "name", before: "Acme" }],
      kind: "record_updated",
    });
    assert.deepEqual(kept, {
      changes: [{ after: "Globex", attributeId: "name", before: "Acme" }],
      kind: "record_updated",
    });
    assert.equal("cleared" in kept, false);
  });

  test("a kept change needs its values", () => {
    assert.equal(
      activityBodySchema.safeParse({ changes: [{ attributeId: "name" }], kind: "record_updated" })
        .success,
      false,
    );
  });

  test("an entry carries one undo state", () => {
    const entry = {
      actor: { id: "u1", name: "Owen", type: "user" },
      agentSessionId: null,
      createdAt: "2026-11-08T09:00:00.000Z",
      id: "e1",
      objectId: null,
      objectLabel: null,
      recordId: null,
      revertsId: null,
      viewName: null,
      ...PRUNED[3],
    };
    assert.equal(
      activityEntrySchema.safeParse({
        ...entry,
        undo: { code: "cleared", reason: "Its values were cleared.", state: "refused" },
      }).success,
      true,
    );
    assert.equal(
      activityEntrySchema.safeParse({ ...entry, undo: { reason: "No code.", state: "refused" } })
        .success,
      false,
    );
  });
});
