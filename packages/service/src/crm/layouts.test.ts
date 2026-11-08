// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import { attributeRef } from "@repo/contract/crm/attribute-ref";
import type {
  Layout,
  ResolvedSection,
  SaveLayoutForEveryoneInput,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { LAYOUT_SURFACES } from "@repo/contract/plugin/slots";
import { workspacePluginManifestSchema } from "@repo/contract/plugin/workspace-plugin-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, layer } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { createPluginRegistry } from "../plugins/registry";
import { setPluginEnabled } from "../plugins/runtime";
import { createWorkspacePlugin, resetWorkspacePlugin } from "../plugins/workspace-plugins";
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
import { getLayout, saveLayoutForEveryone, updateLayout } from "./layouts";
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

const saveForEveryone = (workspace: WorkspaceContext, input: SaveLayoutForEveryoneInput) =>
  saveLayoutForEveryone(workspace, input, options);

/** A record page's layout as `workspace` reads it. */
const read = async (workspace: WorkspaceContext, object = "companies") => {
  const answer = await getLayout(workspace, record(object), options);
  return answer.layout;
};

const empty = { customized: false, doc: { items: {}, order: {} } };

/** A workspace plugin panel's body: one heading. */
const heading = (text: string) => ({ kind: "spec", spec: { root: { text, type: "heading" } } });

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

  test("every surface reads its defaults", async () => {
    for (const surface of LAYOUT_SURFACES) {
      const input = surface === "record" ? record("companies") : { surface };
      const { layout: resolved } = await getLayout(fixture.workspace, input, options);
      assert.equal(resolved.surface, surface);
      assert.deepEqual(resolved.layers, { everyone: empty, me: empty });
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

  test("a workspace plugin's panels are sections only for those who see it, and take no options", async () => {
    const manifest = workspacePluginManifestSchema.parse({
      description: "Deals at a glance.",
      icon: "chart-line",
      id: "ws-glance",
      name: "Glance",
      panels: [
        {
          body: heading("Glance"),
          default: { order: 15 },
          icon: "chart-line",
          id: "glance",
          slot: "record.aside",
          title: "Glance",
          when: { objects: ["companies"] },
        },
        { body: heading("Later"), icon: "star", id: "later", slot: "record.tabs", title: "Later" },
      ],
    });
    await createWorkspacePlugin(member, { manifest });
    const GLANCE = "ws-glance/glance";
    const mine = await read(member);
    assert.deepEqual(idsIn(mine, "record.aside"), [FIELDS, GLANCE, RELATED, SUMMARY]);
    const glance = mine.contributions.find((contribution) => contribution.id === GLANCE);
    assert.ok(glance);
    assert.deepEqual(glance.plugin, {
      audience: "me",
      id: "ws-glance",
      name: "Glance",
      origin: "workspace",
    });
    assert.equal(glance.optionsSchema, null);
    assert.equal(sectionOf(mine, GLANCE).pluginId, "ws-glance");
    assert.deepEqual(mine.offered, [REVENUE, "ws-glance/later"]);
    const onPeople = sectionOf(await read(member, "people"), GLANCE);
    assert.equal(onPeople.state, "not_applicable");
    assert.equal(onPeople.shown, false);
    assert.deepEqual(idsIn(await read(fixture.workspace), "record.aside"), [
      FIELDS,
      RELATED,
      SUMMARY,
    ]);

    await assert.rejects(
      update(member, {
        ...record("companies"),
        ops: [{ id: GLANCE, op: "configure", options: {} }],
      }),
      hasCode("BAD_REQUEST", /Glance is a workspace plugin's: it takes no options/u),
    );
    const hidden = await update(member, {
      ...record("companies"),
      ops: [{ id: GLANCE, op: "hide" }],
    });
    assert.equal(sectionOf(hidden.layout, GLANCE).shown, false);

    await update(member, { ...record("companies"), ops: [{ op: "reset" }] });
    await resetWorkspacePlugin(member, { pluginId: "ws-glance" });
    assert.equal(idsIn(await read(member), "record.aside").includes(GLANCE), false);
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
    const shared = await saveForEveryone(fixture.workspace, {
      ...record("deals"),
      ops: [{ id: RELATED, op: "hide" }],
    });
    assert.equal(sectionOf(shared.layout, RELATED).hiddenBy, "everyone");
    assert.equal(shared.layout.layers.everyone.customized, true);
    const mine = await update(member, {
      ...record("deals"),
      ops: [
        { id: RELATED, op: "show" },
        { id: FIELDS, op: "configure", options: { attributes: ["stage", "Name"] } },
      ],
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
    assert.deepEqual(owners.layers.me, empty);
    assert.equal(sectionOf(owners, FIELDS).optionsFrom, "default");
  });

  test("two first writes at once each keep what they set", async () => {
    await Promise.all(
      [FIELDS, RELATED].map((id) =>
        update(fixture.workspace, { ...record("people"), ops: [{ id, op: "hide" }] }),
      ),
    );
    const people = await read(fixture.workspace, "people");
    assert.equal(sectionOf(people, FIELDS).hiddenBy, "me");
    assert.equal(sectionOf(people, RELATED).hiddenBy, "me");
    assert.deepEqual(people.layers.everyone, empty);
  });

  test("saving for everyone moves a person's changes, all or by section, out of their own", async () => {
    const some = await saveForEveryone(fixture.workspace, {
      ...record("people"),
      promote: [FIELDS],
    });
    assert.equal(sectionOf(some.layout, FIELDS).hiddenBy, "everyone");
    assert.equal(sectionOf(some.layout, RELATED).hiddenBy, "me");
    assert.deepEqual(Object.keys(some.layout.layers.me.doc.items), [RELATED]);
    const all = await saveForEveryone(fixture.workspace, { ...record("people"), promote: true });
    assert.equal(sectionOf(all.layout, RELATED).hiddenBy, "everyone");
    assert.deepEqual(all.layout.layers.me, empty);
    // Another member sees it too.
    const members = await read(member, "people");
    assert.equal(sectionOf(members, FIELDS).hiddenBy, "everyone");
    assert.equal(sectionOf(members, RELATED).hiddenBy, "everyone");
  });

  test("a change of a person's that everyone's has since overtaken stops applying", async () => {
    await update(member, { ...record("people"), ops: [{ id: ACTIVITY, op: "hide" }] });
    await saveForEveryone(fixture.workspace, {
      ...record("people"),
      ops: [{ id: ACTIVITY, op: "hide" }],
    });
    const overtaken = await read(member, "people");
    assert.equal(sectionOf(overtaken, ACTIVITY).hiddenBy, "everyone");
    assert.deepEqual(overtaken.layers.me, empty);
    // Their next write drops it.
    await update(member, { ...record("people"), ops: [{ id: RELATED, op: "show" }] });
    const { object: people } = await getObject(fixture.workspace, "people");
    const [stored] = await db
      .select({ fields: layer.fields })
      .from(layer)
      .where(and(eq(layer.objectId, people.id), eq(layer.userId, memberId)));
    assert.deepEqual(Object.keys(stored?.fields ?? {}), [`section:${RELATED}`]);
  });

  test("a reset puts everyone's layout back, a section or all of it", async () => {
    const untouched = await saveForEveryone(fixture.workspace, {
      ops: [{ op: "reset" }],
      surface: "home",
    });
    assert.deepEqual(untouched.layout.layers.everyone, empty);
    const target = record("companies");
    await saveForEveryone(fixture.workspace, {
      ...target,
      ops: [
        { id: RELATED, op: "hide" },
        { before: FIELDS, id: SUMMARY, op: "move" },
      ],
    });
    const one = await saveForEveryone(fixture.workspace, {
      ...target,
      ops: [{ id: SUMMARY, op: "reset" }],
    });
    assert.deepEqual(idsIn(one.layout, "record.aside"), [FIELDS, RELATED, SUMMARY]);
    assert.equal(sectionOf(one.layout, RELATED).hiddenBy, "everyone");
    const all = await saveForEveryone(fixture.workspace, { ...target, ops: [{ op: "reset" }] });
    assert.deepEqual(all.layout.layers.everyone, empty);
    await update(member, { ...target, ops: [{ id: RELATED, op: "hide" }] });
    const reset = await update(member, { ...target, ops: [{ op: "reset" }] });
    assert.deepEqual(reset.layout.layers.me, empty);
    assert.equal(sectionOf(reset.layout, RELATED).shown, true);
  });

  test("turning a plugin off keeps its entries and marks its sections; on, they come back", async () => {
    await saveForEveryone(fixture.workspace, {
      ...record("companies"),
      ops: [{ before: FIELDS, id: SUMMARY, op: "move" }],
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
    await saveForEveryone(fixture.workspace, {
      ...record("companies"),
      ops: [{ id: FIELDS, op: "configure", options: { attributes: ["industry", "name"] } }],
    });
    const { attributes } = await getObject(fixture.workspace, "companies");
    const name = attributes.find((attribute) => attribute.slug === "name");
    await deleteAttribute(fixture.workspace, { attribute: "industry", object: "companies" });
    const afterDelete = await read(fixture.workspace);
    assert.deepEqual(sectionOf(afterDelete, FIELDS).options, { attributes: [name?.id] });
    await assert.rejects(
      saveForEveryone(fixture.workspace, {
        ...record("companies"),
        ops: [{ id: FIELDS, op: "configure", options: { attributes: ["nope"] } }],
      }),
      hasCode("BAD_REQUEST", /^ops\[0\] \(configure\): attributes: Companies has no field "nope"/u),
    );
  });

  test("an op that can't apply is BAD_REQUEST naming it", async () => {
    await assert.rejects(
      update(fixture.workspace, {
        ops: [{ id: "test-pages/nowhere", op: "hide" }],
        surface: "home",
      }),
      hasCode(
        "BAD_REQUEST",
        `ops[0] (hide): "test-pages/nowhere" isn't a section of the home page. Its sections: test-pages/objects.`,
      ),
    );
  });

  test("a plugin has no layer of its own; a read key can't change layouts, a write key not everyone's", async () => {
    const plugin = createWorkspaceContext({
      actor: { id: "test-extras", name: "Test extras", type: "plugin" },
      organizationId: fixture.organizationId,
    });
    await assert.rejects(
      update(plugin, { ops: [{ op: "reset" }], surface: "home" }),
      hasCode("FORBIDDEN"),
    );
    const keyClient = (scope: "read" | "write") =>
      routerClientFor({
        key: {
          creatorId: fixture.userId,
          creatorRole: "owner",
          expiresAt: null,
          id: randomUUID(),
          name: `${scope} key`,
          organizationId: fixture.organizationId,
          scope,
        },
        kind: "api_key",
      });
    await assert.rejects(
      keyClient("read").layouts.update({
        ops: [{ op: "reset" }],
        surface: "home",
        workspace: fixture.slug,
      }),
      hasCode("FORBIDDEN", /\(write\)/u),
    );
    await assert.rejects(
      keyClient("write").layouts.saveForEveryone({
        ops: [{ op: "reset" }],
        surface: "home",
        workspace: fixture.slug,
      }),
      hasCode("FORBIDDEN", /\(admin\)/u),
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
        .select({ id: layer.id })
        .from(layer)
        .where(and(eq(layer.organizationId, fixture.organizationId), eq(layer.userId, userId)));
      return rows.length;
    };
    assert.ok((await layersOf(memberId)) > 0);
    await removeMember(fixture.workspace, `${memberId}@example.com`);
    assert.equal(await layersOf(memberId), 0);

    const leaverId = await addMember(fixture.organizationId, "member", "Leo");
    const leaver = createWorkspaceContext({
      actor: { id: leaverId, name: "Leo", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaverId,
    });
    await update(leaver, { ops: [{ id: "test-pages/objects", op: "hide" }], surface: "home" });
    assert.equal(await layersOf(leaverId), 1);
    await leaveWorkspace(leaver);
    assert.equal(await layersOf(leaverId), 0);

    await alterSalesSample(
      fixture.organizationId,
      "CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)",
    );
    const { object: projects } = await getObject(fixture.workspace, "projects");
    await saveForEveryone(fixture.workspace, {
      ...record("projects"),
      ops: [{ id: RELATED, op: "hide" }],
    });
    await db.delete(crmObject).where(eq(crmObject.id, projects.id));
    const left = await db
      .select({ id: layer.id })
      .from(layer)
      .where(
        and(eq(layer.organizationId, fixture.organizationId), eq(layer.objectId, projects.id)),
      );
    assert.deepEqual(left, []);
  });
});
