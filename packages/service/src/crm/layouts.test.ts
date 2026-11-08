// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { layoutChangedData } from "@repo/contract/error-data";
import type {
  Layout,
  ResolvedSection,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { LAYOUT_SURFACES } from "@repo/contract/plugin/slots";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, layout } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { createPluginRegistry } from "../plugins/registry";
import { setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { deleteAttribute } from "./attributes";
import { getLayout, listLayoutHistory, restoreLayout, updateLayout } from "./layouts";
import { getObject } from "./objects";
import { leaveWorkspace, removeMember } from "./team";

/**
 * Layouts against a real database, with a registry of test panels: a core plugin's record, home
 * and shell sections, and an optional plugin's two record sections (one only where an object has
 * a currency field).
 */

const coreFields = BUNDLED_MANIFESTS.find((manifest) => manifest.id === "core-fields");
assert.ok(coreFields);

const pages = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        icon: "list",
        id: "fields",
        options: z.object({ attributes: z.array(attributeRef()).default([]) }),
        slot: "record.aside",
        title: "Fields",
      },
      {
        default: { order: 20 },
        icon: "link",
        id: "related",
        slot: "record.aside",
        title: "Related",
      },
      {
        default: { order: 10 },
        icon: "activity",
        id: "activity",
        slot: "record.tabs",
        title: "Activity",
      },
      { default: { order: 10 }, icon: "house", id: "home", slot: "shell.sidebar", title: "Home" },
      { default: { order: 10 }, icon: "list", id: "objects", slot: "home.main", title: "Objects" },
    ],
  },
  description: "Test sections.",
  icon: "box",
  id: "test-pages",
  name: "Test pages",
  tier: "core",
});

const extras = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 30 },
        icon: "star",
        id: "summary",
        slot: "record.aside",
        title: "Summary",
      },
      {
        icon: "chart-line",
        id: "revenue",
        slot: "record.tabs",
        title: "Revenue",
        when: { attributeTypes: ["currency"] },
      },
    ],
  },
  description: "Optional test sections.",
  icon: "box",
  id: "test-extras",
  name: "Test extras",
  tier: "default",
});

const registry = createPluginRegistry([coreFields, pages, extras], {
  "core-fields": BUNDLED_SERVERS["core-fields"],
  "test-extras": null,
  "test-pages": null,
});
const options = { registry };

const FIELDS = "test-pages/fields";
const RELATED = "test-pages/related";
const ACTIVITY = "test-pages/activity";
const SUMMARY = "test-extras/summary";
const REVENUE = "test-extras/revenue";

const sectionsIn = (resolved: Layout, slot: string) =>
  resolved.slots.find((candidate) => candidate.slot === slot)?.sections ?? [];

const idsIn = (resolved: Layout, slot: string) =>
  sectionsIn(resolved, slot).map((section) => section.id);

const sectionOf = (resolved: Layout, id: string): ResolvedSection => {
  const found = resolved.slots
    .flatMap((slot) => slot.sections)
    .find((section) => section.id === id);
  assert.ok(found, id);
  return found;
};

const record = (object: string) => ({ object, surface: "record" as const });

const update = (workspace: WorkspaceContext, input: UpdateLayoutInput) =>
  updateLayout(workspace, input, options);

/** A record page's layout as `workspace` reads it. */
const read = async (workspace: WorkspaceContext, object = "companies") => {
  const answer = await getLayout(workspace, record(object), options);
  return answer.layout;
};

/** A CONFLICT over a revision that is no longer the layer's (`layoutChangedData`). */
const layoutChangedError = (error: Error) =>
  hasCode("CONFLICT", /changed since it was read/u)(error) &&
  "data" in error &&
  layoutChangedData.safeParse(error.data).success;

describe("layouts", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let other: TestWorkspace;
  let member: WorkspaceContext;
  let memberId: string;

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesSample(fixture.organizationId);
    other = await createTestWorkspace("Stranger");
    await connectSalesSample(other.organizationId);
    memberId = await addMember(fixture.organizationId, "member", "Mia");
    member = createWorkspaceContext({
      actor: { id: memberId, name: "Mia", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: memberId,
    });
  });

  after(async () => {
    await fixture.remove();
    await other.remove();
    await closeTestPools();
  });

  test("every surface reads its defaults at revision 0", async () => {
    for (const surface of LAYOUT_SURFACES) {
      const input = surface === "record" ? record("companies") : { surface };
      const { layout: resolved } = await getLayout(fixture.workspace, input, options);
      assert.equal(resolved.surface, surface);
      assert.deepEqual(resolved.layers.everyone, {
        customized: false,
        doc: { items: {}, order: {} },
        revision: 0,
      });
      assert.equal(resolved.layers.me.revision, 0);
      assert.deepEqual(resolved.diagnostics, []);
    }
    const companies = await read(fixture.workspace);
    assert.deepEqual(idsIn(companies, "record.aside"), [FIELDS, RELATED, SUMMARY]);
    assert.deepEqual(idsIn(companies, "record.tabs"), [ACTIVITY]);
    // Revenue applies where there is a currency field (companies), not on people.
    assert.deepEqual(companies.offered, [REVENUE]);
    const people = await read(fixture.workspace, "people");
    assert.deepEqual(people.offered, []);
    assert.equal(
      people.contributions.find((contribution) => contribution.id === REVENUE)?.state,
      "not_applicable",
    );
  });

  test("a record layout is the same read by slug or id, and names its object's slug", async () => {
    const { object } = await getObject(fixture.workspace, "companies");
    const bySlug = await read(fixture.workspace, "companies");
    const byId = await read(fixture.workspace, object.id);
    assert.deepEqual(byId, bySlug);
    assert.deepEqual(bySlug.object, {
      id: object.id,
      labelPlural: object.labelPlural,
      slug: "companies",
    });
  });

  test("everyone's layer, then each member's own; another member sees only everyone's", async () => {
    const shared = await update(fixture.workspace, {
      ...record("deals"),
      audience: "everyone",
      ops: [{ id: RELATED, op: "hide" }],
      revision: 0,
    });
    assert.equal(sectionOf(shared.layout, RELATED).hiddenBy, "everyone");
    assert.equal(shared.layout.layers.everyone.revision, 1);
    const mine = await update(member, {
      ...record("deals"),
      audience: "me",
      ops: [
        { id: RELATED, op: "show" },
        { id: FIELDS, op: "configure", options: { attributes: ["stage", "Name"] } },
      ],
      revision: 0,
    });
    const fields = sectionOf(mine.layout, FIELDS);
    const { attributes } = await getObject(fixture.workspace, "deals");
    const idOf = (slug: string) => attributes.find((attribute) => attribute.slug === slug)?.id;
    // Configured by slug and label, stored and answered by id.
    assert.deepEqual(fields.options, { attributes: [idOf("stage"), idOf("name")] });
    assert.equal(fields.optionsFrom, "me");
    assert.equal(sectionOf(mine.layout, RELATED).shown, true);
    assert.equal(sectionOf(mine.layout, RELATED).setBy, "me");
    assert.equal(mine.layout.layers.me.customized, true);
    // The owner has no layer of their own here: they see everyone's.
    const owners = await read(fixture.workspace, "deals");
    assert.equal(sectionOf(owners, RELATED).shown, false);
    assert.equal(owners.layers.me.revision, 0);
    assert.equal(sectionOf(owners, FIELDS).optionsFrom, "default");
  });

  test("a stale write is CONFLICT; of two first writes at once exactly one wins", async () => {
    await assert.rejects(
      update(fixture.workspace, {
        ...record("deals"),
        audience: "everyone",
        ops: [{ id: ACTIVITY, op: "hide" }],
        revision: 0,
      }),
      layoutChangedError,
    );
    const outcomes = await Promise.allSettled(
      [FIELDS, RELATED].map((id) =>
        update(fixture.workspace, {
          audience: "everyone",
          ops: [{ id, op: "hide" }],
          revision: 0,
          ...record("people"),
        }),
      ),
    );
    assert.deepEqual(outcomes.map((outcome) => outcome.status).toSorted(), [
      "fulfilled",
      "rejected",
    ]);
    const lost = outcomes.find((outcome) => outcome.status === "rejected");
    assert.ok(lost?.status === "rejected" && hasCode("CONFLICT")(lost.reason));
    const people = await read(fixture.workspace, "people");
    assert.equal(people.layers.everyone.revision, 1);
  });

  test("a reset is a new revision; resetting nothing writes nothing; history names kinds and actors", async () => {
    const untouched = await update(fixture.workspace, {
      audience: "everyone",
      ops: [{ op: "reset" }],
      revision: 0,
      surface: "home",
    });
    assert.equal(untouched.layout.layers.everyone.revision, 0);
    const homeHistory = await listLayoutHistory(fixture.workspace, {
      audience: "everyone",
      surface: "home",
    });
    assert.deepEqual(homeHistory.revisions, []);
    const target = record("companies");
    await update(fixture.workspace, {
      ...target,
      audience: "everyone",
      ops: [
        { id: RELATED, op: "hide" },
        { before: FIELDS, id: SUMMARY, op: "move" },
      ],
      revision: 0,
    });
    const one = await update(fixture.workspace, {
      ...target,
      audience: "everyone",
      ops: [{ id: SUMMARY, op: "reset" }],
      revision: 1,
    });
    assert.deepEqual(idsIn(one.layout, "record.aside"), [FIELDS, RELATED, SUMMARY]);
    assert.equal(sectionOf(one.layout, RELATED).hiddenBy, "everyone");
    const all = await update(fixture.workspace, {
      ...target,
      audience: "everyone",
      ops: [{ op: "reset" }],
      revision: 2,
    });
    assert.equal(all.layout.layers.everyone.customized, false);
    assert.equal(all.layout.layers.everyone.revision, 3);
    const restored = await restoreLayout(
      fixture.workspace,
      { ...target, audience: "everyone", revision: 3, to: 1 },
      options,
    );
    assert.equal(restored.layout.layers.everyone.revision, 4);
    assert.deepEqual(idsIn(restored.layout, "record.aside"), [SUMMARY, FIELDS, RELATED]);
    const { revisions } = await listLayoutHistory(fixture.workspace, {
      ...target,
      audience: "everyone",
    });
    assert.deepEqual(
      revisions.map(({ actor, change, revision }) => [revision, change.kind, actor]),
      [
        [4, "restore", { name: "Owner", type: "user" }],
        [3, "update", { name: "Owner", type: "user" }],
        [2, "update", { name: "Owner", type: "user" }],
        [1, "update", { name: "Owner", type: "user" }],
      ],
    );
    assert.deepEqual(revisions[0]?.change, { from: 1, kind: "restore" });
  });

  test("52 saves keep the last 50; restoring a pruned version is NOT_FOUND", async () => {
    const target = { audience: "me" as const, surface: "shell" as const };
    for (let revision = 0; revision < 52; revision += 1) {
      await update(fixture.workspace, {
        ...target,
        ops: [{ id: "test-pages/home", op: revision % 2 === 0 ? "hide" : "show" }],
        revision,
      });
    }
    const { revisions } = await listLayoutHistory(fixture.workspace, target);
    assert.equal(revisions.length, 50);
    assert.equal(revisions[0]?.revision, 52);
    assert.equal(revisions.at(-1)?.revision, 3);
    await assert.rejects(
      restoreLayout(fixture.workspace, { ...target, revision: 52, to: 2 }, options),
      hasCode("NOT_FOUND", "Version 2 of this layout isn't kept (the last 50 are)."),
    );
    const back = await restoreLayout(
      fixture.workspace,
      { ...target, revision: 52, to: 3 },
      options,
    );
    assert.equal(back.layout.layers.me.revision, 53);
  });

  test("turning a plugin off keeps its entries and marks its sections; on, they come back", async () => {
    const target = record("companies");
    const current = await read(fixture.workspace);
    await update(fixture.workspace, {
      ...target,
      audience: "everyone",
      ops: [{ before: FIELDS, id: SUMMARY, op: "move" }],
      revision: current.layers.everyone.revision,
    });
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "test-extras" }, options);
    const off = await read(fixture.workspace);
    assert.equal(sectionOf(off, SUMMARY).state, "plugin_off");
    assert.equal(sectionOf(off, SUMMARY).shown, false);
    assert.deepEqual(off.layers.everyone.doc.order["record.aside"]?.[0], SUMMARY);
    assert.deepEqual(
      off.diagnostics.map(({ code, id }) => [code, id]),
      [["PLUGIN_OFF", SUMMARY]],
    );
    // Offered while off (an admin can turn it on), unless it can't apply here.
    assert.deepEqual(off.offered, [REVENUE]);
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "test-extras" }, options);
    const on = await read(fixture.workspace);
    assert.deepEqual(idsIn(on, "record.aside").slice(0, 2), [SUMMARY, FIELDS]);
    assert.equal(sectionOf(on, SUMMARY).shown, true);
  });

  test("a configured attribute that is deleted drops out on read", async () => {
    const current = await read(fixture.workspace);
    await update(fixture.workspace, {
      ...record("companies"),
      audience: "everyone",
      ops: [{ id: FIELDS, op: "configure", options: { attributes: ["industry", "name"] } }],
      revision: current.layers.everyone.revision,
    });
    const { attributes } = await getObject(fixture.workspace, "companies");
    const name = attributes.find((attribute) => attribute.slug === "name");
    await deleteAttribute(fixture.workspace, { attribute: "industry", object: "companies" });
    const afterDelete = await read(fixture.workspace);
    assert.deepEqual(sectionOf(afterDelete, FIELDS).options, { attributes: [name?.id] });
    await assert.rejects(
      update(fixture.workspace, {
        ...record("companies"),
        audience: "everyone",
        ops: [{ id: FIELDS, op: "configure", options: { attributes: ["nope"] } }],
        revision: current.layers.everyone.revision + 1,
      }),
      hasCode("BAD_REQUEST", /^ops\[0\] \(configure\): attributes: Companies has no field "nope"/u),
    );
  });

  test("an op that can't apply is BAD_REQUEST naming it", async () => {
    await assert.rejects(
      update(fixture.workspace, {
        audience: "me",
        ops: [{ id: "test-pages/nowhere", op: "hide" }],
        revision: 0,
        surface: "home",
      }),
      hasCode(
        "BAD_REQUEST",
        `ops[0] (hide): "test-pages/nowhere" isn't a section of the home page. Its sections: test-pages/objects.`,
      ),
    );
  });

  test("a plugin can't change a layer of its own; a read-only key can't change layouts", async () => {
    const plugin = createWorkspaceContext({
      actor: { id: "test-extras", name: "Test extras", type: "plugin" },
      organizationId: fixture.organizationId,
    });
    await assert.rejects(
      update(plugin, { audience: "me", ops: [{ op: "reset" }], revision: 0, surface: "home" }),
      hasCode("FORBIDDEN"),
    );
    const key = routerClientFor({
      key: {
        creatorId: fixture.userId,
        creatorRole: "owner",
        expiresAt: null,
        id: randomUUID(),
        name: "Read only",
        organizationId: fixture.organizationId,
        scope: "read",
      },
      kind: "api_key",
    });
    await assert.rejects(
      key.layouts.update({ audience: "me", ops: [{ op: "reset" }], revision: 0, surface: "home" }),
      hasCode("FORBIDDEN", /\(write\)/u),
    );
  });

  test("another workspace's object is NOT_FOUND; a keyless object has no record page", async () => {
    const { object } = await getObject(other.workspace, "companies");
    await assert.rejects(read(fixture.workspace, object.id), hasCode("NOT_FOUND"));
    await alterSalesSample(
      fixture.organizationId,
      "CREATE TABLE notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)",
    );
    const { object: notes } = await getObject(fixture.workspace, "notes");
    await db
      .update(crmObject)
      .set({ primaryKey: null })
      .where(and(eq(crmObject.organizationId, fixture.organizationId), eq(crmObject.id, notes.id)));
    await assert.rejects(
      read(fixture.workspace, "notes"),
      hasCode("BAD_REQUEST", "Notes has no record pages: it has no key."),
    );
  });

  test("a member's layers go with their membership; an object's with the object", async () => {
    const layersOf = async (userId: string) => {
      const rows = await db
        .select({ id: layout.id })
        .from(layout)
        .where(and(eq(layout.organizationId, fixture.organizationId), eq(layout.userId, userId)));
      return rows.length;
    };
    assert.equal(await layersOf(memberId), 1);
    await removeMember(fixture.workspace, `${memberId}@example.com`);
    assert.equal(await layersOf(memberId), 0);

    const leaverId = await addMember(fixture.organizationId, "member", "Leo");
    const leaver = createWorkspaceContext({
      actor: { id: leaverId, name: "Leo", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaverId,
    });
    await update(leaver, {
      audience: "me",
      ops: [{ id: "test-pages/objects", op: "hide" }],
      revision: 0,
      surface: "home",
    });
    assert.equal(await layersOf(leaverId), 1);
    await leaveWorkspace(leaver);
    assert.equal(await layersOf(leaverId), 0);

    await alterSalesSample(
      fixture.organizationId,
      "CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)",
    );
    const { object: projects } = await getObject(fixture.workspace, "projects");
    await update(fixture.workspace, {
      ...record("projects"),
      audience: "everyone",
      ops: [{ id: RELATED, op: "hide" }],
      revision: 0,
    });
    await db.delete(crmObject).where(eq(crmObject.id, projects.id));
    const left = await db
      .select({ id: layout.id })
      .from(layout)
      .where(
        and(eq(layout.organizationId, fixture.organizationId), eq(layout.objectId, projects.id)),
      );
    assert.deepEqual(left, []);
  });
});
