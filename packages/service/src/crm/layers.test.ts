// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { MAX_LAYER_PATHS } from "@repo/contract/layer/layer-schema";
import { withEveryone, withMine } from "@repo/contract/layer/layers";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { layer } from "@repo/db/drizzle-schema";

import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode, violatesCheck } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { sessionWorkspace } from "../workspace/workspace-context";
import { listActivity, undoActivity } from "./activity";
import { readLayers, writeLayers } from "./layers";

describe("layers", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace("Lane");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a write makes a target's layer, and one that changes nothing answers no delta", async () => {
    const home = { kind: "home" } as const;
    const hide = { set: { "section:a/b": { hidden: true } } };
    const first = await writeLayers(fixture.workspace, home, ["me"], (layers) => ({
      ...layers,
      me: withMine(layers, hide),
    }));
    assert.deepEqual(first.deltas.me?.after, { "section:a/b": { value: { hidden: true } } });
    const again = await writeLayers(fixture.workspace, home, ["me"], (layers) => ({
      ...layers,
      me: withMine(layers, hide),
    }));
    assert.deepEqual(again.deltas, {});
    const read = await readLayers(db, fixture.workspace, home);
    assert.deepEqual(read, { everyone: {}, me: { "section:a/b": { value: { hidden: true } } } });
  });

  test("a person's value records everyone's under it, and goes stale when that changes", async () => {
    const shell = { kind: "shell" } as const;
    await writeLayers(fixture.workspace, shell, ["everyone"], (layers) => ({
      ...layers,
      everyone: withEveryone(layers.everyone, { set: { "order:shell.sidebar": ["x"] } }),
    }));
    const { after: mine } = await writeLayers(fixture.workspace, shell, ["me"], (layers) => ({
      ...layers,
      me: withMine(layers, { set: { "order:shell.sidebar": ["y"] } }),
    }));
    assert.deepEqual(mine.me, { "order:shell.sidebar": { base: ["x"], value: ["y"] } });
    const { after: overtaken } = await writeLayers(
      fixture.workspace,
      shell,
      ["everyone", "me"],
      (layers) => {
        const everyone = withEveryone(layers.everyone, { set: { "order:shell.sidebar": ["z"] } });
        return { everyone, me: withMine({ everyone, me: layers.me }, {}) };
      },
    );
    assert.deepEqual(overtaken.me, {}, "the next write of theirs prunes a stale value");
  });

  test("a layer that no longer parses reads as empty", async () => {
    // An entry without its value: jsonb the schema refuses.
    await db.execute(
      sql`INSERT INTO layer (organization_id, target, fields)
        VALUES (${fixture.organizationId}, 'home', '{"section:a/b": {"hidden": true}}'::jsonb)`,
    );
    const read = await readLayers(db, fixture.workspace, { kind: "home" });
    assert.deepEqual(read.everyone, {});
  });

  test("a write past the paths a layer keeps is refused, and nothing is stored", async () => {
    const shell = { kind: "shell" } as const;
    const set = Object.fromEntries(
      Array.from({ length: MAX_LAYER_PATHS + 1 }, (_, index) => [`section:s${index}`, {}]),
    );
    await assert.rejects(
      writeLayers(fixture.workspace, shell, ["me"], (layers) => ({
        ...layers,
        me: withMine(layers, { set }),
      })),
      hasCode(
        "BAD_REQUEST",
        `This change can't be kept: A layer sets at most ${MAX_LAYER_PATHS} paths`,
      ),
    );
    const read = await readLayers(db, fixture.workspace, shell);
    assert.equal(Object.keys(read.me).length, 0);
  });

  test("a Just-me change is logged for its owner alone, and its undo puts the layer back", async () => {
    const memberId = await addMember(fixture.organizationId, "member", "Mo");
    const member = sessionWorkspace({ id: memberId, name: "Mo" }, fixture.organizationId, "member");
    const home = { kind: "home" } as const;
    const { activityIds } = await writeLayers(fixture.workspace, home, ["me"], (layers) => ({
      ...layers,
      me: withMine(layers, { set: { "section:undo/me": { hidden: true } } }),
    }));
    const [entryId = ""] = activityIds;
    const owners = await listActivity(fixture.workspace, { kinds: ["layer_updated"], limit: 50 });
    const entry = owners.entries.find((candidate) => candidate.id === entryId);
    assert.ok(entry?.kind === "layer_updated" && entry.cleared !== true);
    assert.equal(entry.audience, "me");
    assert.deepEqual(entry.after, { "section:undo/me": { value: { hidden: true } } });
    const members = await listActivity(member, { kinds: ["layer_updated"], limit: 50 });
    assert.equal(
      members.entries.some((candidate) => candidate.id === entryId),
      false,
      "someone else's Just-me change isn't theirs to see",
    );
    await assert.rejects(undoActivity(member, { activityIds: [entryId] }), hasCode("NOT_FOUND"));

    await undoActivity(fixture.workspace, { activityIds: [entryId] });
    const read = await readLayers(db, fixture.workspace, home);
    assert.equal(read.me["section:undo/me"], undefined);
  });

  test("an undo of everyone's layer is an admin's, and refused once its path changed again", async () => {
    const memberId = await addMember(fixture.organizationId, "member", "Max");
    const member = sessionWorkspace(
      { id: memberId, name: "Max" },
      fixture.organizationId,
      "member",
    );
    const shell = { kind: "shell" } as const;
    const first = await writeLayers(fixture.workspace, shell, ["everyone"], (layers) => ({
      ...layers,
      everyone: withEveryone(layers.everyone, { set: { "order:shell.sidebar": ["first"] } }),
    }));
    const [firstId = ""] = first.activityIds;
    await assert.rejects(undoActivity(member, { activityIds: [firstId] }), hasCode("FORBIDDEN"));
    await writeLayers(fixture.workspace, shell, ["everyone"], (layers) => ({
      ...layers,
      everyone: withEveryone(layers.everyone, { set: { "order:shell.sidebar": ["second"] } }),
    }));
    await assert.rejects(
      undoActivity(fixture.workspace, { activityIds: [firstId] }),
      hasCode("CONFLICT", /changed again since/u),
    );
  });

  test("a write to a view or object that isn't there is NOT_FOUND", async () => {
    await assert.rejects(
      writeLayers(
        fixture.workspace,
        { kind: "view", viewId: randomUUID() },
        ["me"],
        (layers) => layers,
      ),
      hasCode("NOT_FOUND", "No such view in this workspace."),
    );
    await assert.rejects(
      writeLayers(
        fixture.workspace,
        { kind: "record", objectId: randomUUID() },
        ["everyone"],
        (layers) => layers,
      ),
      hasCode("NOT_FOUND", "No such object in this workspace."),
    );
  });

  test("the store refuses a layer whose ids don't fit its target", async () => {
    // A stray id would be a second layer of one target for the same audience.
    const stray = { fields: {}, organizationId: fixture.organizationId };
    const refused = [
      { ...stray, pluginId: "ws-x", target: "shell" as const },
      { ...stray, target: "plugin" as const },
      { ...stray, target: "view" as const },
    ];
    for (const row of refused) {
      await assert.rejects(db.insert(layer).values(row), violatesCheck("layer_target_check"));
    }
  });
});
