import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { fieldRef } from "@repo/contract/field/field-ref";
import type {
  Layout,
  SaveLayoutForEveryoneInput,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { LAYOUT_SURFACES } from "@repo/contract/plugin/places";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { layers, objects } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { deleteField } from "../field/fields";
import { leaveWorkspace, removeMember } from "../member/members";
import { getObject } from "../object/objects";
import { setPluginEnabled } from "../plugin/plugins";
import { createPluginRegistry } from "../plugin/registry";
import { createWorkspacePlugin, resetWorkspacePlugin } from "../plugin/workspace-plugins";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  addMember,
  alterSalesSample,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
  testKeyPrincipal,
} from "../testing/workspace.fixture";
import { sessionWorkspace } from "../workspace/workspace-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { getLayout, saveLayoutForEveryone, updateLayout } from "./layouts";

const pages = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        icon: "list",
        id: "fields",
        options: z.object({ fields: z.array(fieldRef()).default([]) }),
        place: "record.side",
        title: "Fields",
      },
      {
        default: { order: 20 },
        icon: "link",
        id: "related",
        place: "record.side",
        title: "Related",
      },
      {
        default: { order: 10 },
        icon: "activity",
        id: "activity",
        place: "record.tabs",
        title: "Activity",
      },
      { default: { order: 10 }, icon: "house", id: "home", place: "sidebar", title: "Home" },
      { default: { order: 10 }, icon: "list", id: "objects", place: "home", title: "Objects" },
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
        place: "record.side",
        title: "Summary",
      },
      {
        icon: "chart-line",
        id: "revenue",
        place: "record.tabs",
        title: "Revenue",
        when: { fieldTypes: ["currency"] },
      },
    ],
  },
  description: "Optional test sections.",
  icon: "box",
  id: "test-extras",
  name: "Test extras",
  tier: "default",
});

const registry = createPluginRegistry([pages, extras], {
  "test-extras": null,
  "test-pages": null,
});

const options = { registry };

const FIELDS = "test-pages/fields";
const RELATED = "test-pages/related";
const ACTIVITY = "test-pages/activity";
const SUMMARY = "test-extras/summary";
const REVENUE = "test-extras/revenue";

const sectionsIn = (resolved: Layout, place: string) =>
  resolved.places.find((candidate) => candidate.place === place)?.sections ?? [];

const idsIn = (resolved: Layout, place: string) =>
  sectionsIn(resolved, place).map((section) => section.id);

const sectionOf = (resolved: Layout, id: string) => {
  const found = resolved.places
    .flatMap((place) => place.sections)
    .find((section) => section.id === id);

  assert.ok(found, id);

  return found;
};

const record = (object: string) => ({ object, surface: "record" as const });

const update = async (workspace: WorkspaceContext, input: UpdateLayoutInput) =>
  await updateLayout(workspace, input, options);

const saveForEveryone = async (workspace: WorkspaceContext, input: SaveLayoutForEveryoneInput) =>
  await saveLayoutForEveryone(workspace, input, options);

const read = async (workspace: WorkspaceContext, object = "companies") => {
  const answer = await getLayout(workspace, record(object), options);

  return answer.layout;
};

const empty = { customized: false, doc: { items: {}, order: {} } };

const heading = (text: string) => ({ kind: "spec", spec: { root: { text, type: "heading" } } });

describe("layouts", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let other: TestWorkspace;
  let member: WorkspaceContext;
  let memberId: string;

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    await connectSalesSample(fixture.workspaceId);
    other = await createTestWorkspace("Stranger");
    await connectSalesSample(other.workspaceId);
    memberId = await addMember(fixture.workspaceId, "member", "Mia");
    member = sessionWorkspace({ id: memberId, name: "Mia" }, fixture.workspaceId, "member");
  });

  after(async () => {
    await fixture.remove();
    await other.remove();
    await closeTestPools();
  });

  test("every surface reads its defaults", async () => {
    await runInOrder(LAYOUT_SURFACES, async (surface) => {
      const input = surface === "record" ? record("companies") : { surface };
      const { layout: resolved } = await getLayout(fixture.workspace, input, options);
      assert.equal(resolved.surface, surface);
      assert.deepEqual(resolved.layers, { everyone: empty, me: empty });
      assert.deepEqual(resolved.diagnostics, []);
    });

    const companies = await read(fixture.workspace);
    assert.deepEqual(idsIn(companies, "record.side"), [FIELDS, RELATED, SUMMARY]);
    assert.deepEqual(idsIn(companies, "record.tabs"), [ACTIVITY]);
    assert.deepEqual(companies.offered, [REVENUE]);
    const people = await read(fixture.workspace, "people");
    assert.deepEqual(people.offered, []);
    assert.equal(
      people.contributions.find((contribution) => contribution.id === REVENUE)?.state,
      "not_applicable",
    );
  });

  test("a workspace plugin's panels are sections only for those who see it, and take no options", async () => {
    const manifest: JsonObject = {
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
          place: "record.side",
          title: "Glance",
          when: { objects: ["companies"] },
        },
        { body: heading("Later"), icon: "star", id: "later", place: "record.tabs", title: "Later" },
      ],
    };

    await createWorkspacePlugin(member, { manifest });
    const GLANCE = "ws-glance/glance";
    const mine = await read(member);
    assert.deepEqual(idsIn(mine, "record.side"), [FIELDS, GLANCE, RELATED, SUMMARY]);
    const glance = mine.contributions.find((contribution) => contribution.id === GLANCE);
    assert.ok(glance);
    assert.deepEqual(glance.plugin, {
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
    assert.deepEqual(idsIn(await read(fixture.workspace), "record.side"), [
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
    assert.equal(idsIn(await read(member), "record.side").includes(GLANCE), false);
  });

  test("the shell wears a template and a theme: the built-in default, a person's pick, everyone's, a workspace plugin's", async () => {
    const shell = { surface: "shell" } as const;
    const home = { surface: "home" } as const;
    const OBJECTS = "test-pages/objects";

    const wornBy = async (workspace: WorkspaceContext) => {
      const { layout } = await getLayout(workspace, shell, options);

      return [layout.template?.id, layout.template?.setBy, layout.theme?.id, layout.theme?.setBy];
    };

    const homeOf = async (workspace: WorkspaceContext) => {
      const { layout } = await getLayout(workspace, home, options);

      return layout.places.flatMap((place) =>
        place.sections.filter(({ shown }) => shown).map(({ id }) => id),
      );
    };

    const first = await getLayout(fixture.workspace, shell, options);
    assert.deepEqual(
      first.layout.templates.map((template) => template.id),
      ["ws-fieldnote/template", "ws-youspot/template"],
    );
    assert.deepEqual(
      first.layout.themes.map((theme) => theme.id),
      ["ws-fieldnote/theme", "ws-youspot/theme"],
    );
    const fieldnote = ["ws-fieldnote/template", "default", "ws-fieldnote/theme", "default"];
    assert.deepEqual(await wornBy(fixture.workspace), fieldnote);
    assert.deepEqual(await homeOf(fixture.workspace), [OBJECTS]);
    const recordPage = await read(fixture.workspace);
    assert.deepEqual(
      [recordPage.template, recordPage.templates, recordPage.themes],
      [null, [], []],
    );

    await update(member, { ...shell, ops: [{ id: "ws-youspot/template", op: "template" }] });
    assert.deepEqual(await wornBy(member), [
      "ws-youspot/template",
      "me",
      "ws-youspot/theme",
      "default",
    ]);
    const worn = await getLayout(member, shell, options);
    assert.equal(worn.layout.template?.frame, "tabs");
    assert.deepEqual(await homeOf(member), ["ws-youspot/today", OBJECTS]);
    assert.deepEqual(await wornBy(fixture.workspace), fieldnote);
    assert.deepEqual(await homeOf(fixture.workspace), [OBJECTS]);

    await update(member, { ...home, ops: [{ id: "ws-youspot/today", op: "hide" }] });
    assert.deepEqual(await homeOf(member), [OBJECTS]);
    await update(member, { ...home, ops: [{ op: "reset" }] });

    await update(fixture.workspace, { ...shell, ops: [{ id: "ws-youspot/theme", op: "theme" }] });
    await saveForEveryone(fixture.workspace, { ...shell, promote: ["ws-youspot/theme"] });
    assert.deepEqual(await wornBy(fixture.workspace), [
      "ws-fieldnote/template",
      "default",
      "ws-youspot/theme",
      "everyone",
    ]);

    await createWorkspacePlugin(member, {
      manifest: {
        description: "A dusky template.",
        icon: "palette",
        id: "ws-dusk",
        name: "Dusk",
        templates: [{ frame: "tabs", id: "template", theme: "ws-dusk/dusk", title: "Dusk" }],
        themes: [
          { id: "dusk", theme: { colors: { light: { primary: "#336699" } } }, title: "Dusk" },
        ],
      },
    });

    await update(member, { ...shell, ops: [{ id: "ws-dusk/template", op: "template" }] });
    assert.deepEqual(await wornBy(member), [
      "ws-dusk/template",
      "me",
      "ws-youspot/theme",
      "everyone",
    ]);

    await assert.rejects(
      update(fixture.workspace, { ...shell, ops: [{ id: "ws-dusk/template", op: "template" }] }),
      hasCode("BAD_REQUEST", /"ws-dusk\/template" isn't a template here/u),
    );

    await assert.rejects(
      update(fixture.workspace, { ...home, ops: [{ id: "ws-youspot/template", op: "template" }] }),
      hasCode("BAD_REQUEST", /pick it on the shell/u),
    );

    await resetWorkspacePlugin(member, { pluginId: "ws-dusk" });
    const fallen = await getLayout(member, shell, options);
    assert.deepEqual(
      await wornBy(member),
      fieldnote.with(2, "ws-youspot/theme").with(3, "everyone"),
    );
    assert.deepEqual(
      fallen.layout.diagnostics.map(({ code, layer }) => [code, layer]),
      [["UNKNOWN_TEMPLATE", "me"]],
    );

    await update(member, { ...shell, ops: [{ op: "reset" }] });
    await saveForEveryone(fixture.workspace, { ...shell, ops: [{ op: "reset" }] });
    assert.deepEqual(await wornBy(member), fieldnote);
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
        { id: FIELDS, op: "configure", options: { fields: ["stage", "name"] } },
      ],
    });

    const section = sectionOf(mine.layout, FIELDS);
    const { fields } = await getObject(fixture.workspace, "deals");
    const idOf = (slug: string) => fields.find((field) => field.slug === slug)?.id;
    assert.deepEqual(section.options, { fields: [idOf("stage"), idOf("name")] });
    assert.equal(section.optionsFrom, "me");
    assert.equal(sectionOf(mine.layout, RELATED).shown, true);
    assert.equal(sectionOf(mine.layout, RELATED).setBy, "me");
    assert.equal(mine.layout.layers.me.customized, true);
    const owners = await read(fixture.workspace, "deals");
    assert.equal(sectionOf(owners, RELATED).shown, false);
    assert.deepEqual(owners.layers.me, empty);
    assert.equal(sectionOf(owners, FIELDS).optionsFrom, "default");
  });

  test("two first writes at once each keep what they set", async () => {
    await Promise.all(
      [FIELDS, RELATED].map(
        async (id) =>
          await update(fixture.workspace, { ...record("people"), ops: [{ id, op: "hide" }] }),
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
    await update(member, { ...record("people"), ops: [{ id: RELATED, op: "show" }] });
    const { object: people } = await getObject(fixture.workspace, "people");

    const [stored] = await db
      .select({ entries: layers.entries })
      .from(layers)
      .where(and(eq(layers.objectId, people.id), eq(layers.userId, memberId)));

    assert.deepEqual(Object.keys(stored?.entries ?? {}), [`section:${RELATED}`]);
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

    assert.deepEqual(idsIn(one.layout, "record.side"), [FIELDS, RELATED, SUMMARY]);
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
    assert.deepEqual(off.layers.everyone.doc.order["record.side"]?.[0], SUMMARY);
    assert.deepEqual(
      off.diagnostics.map(({ code, id }) => [code, id]),
      [["PLUGIN_OFF", SUMMARY]],
    );
    assert.deepEqual(off.offered, [REVENUE]);
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "test-extras" }, options);
    const on = await read(fixture.workspace);
    assert.deepEqual(idsIn(on, "record.side").slice(0, 2), [SUMMARY, FIELDS]);
    assert.equal(sectionOf(on, SUMMARY).shown, true);
  });

  test("a configured field that is deleted drops out on read", async () => {
    await saveForEveryone(fixture.workspace, {
      ...record("companies"),
      ops: [{ id: FIELDS, op: "configure", options: { fields: ["industry", "name"] } }],
    });
    const { fields } = await getObject(fixture.workspace, "companies");
    const name = fields.find((field) => field.slug === "name");
    await alterSalesSample(fixture.workspaceId, "ALTER TABLE companies DROP COLUMN industry");
    await deleteField(fixture.workspace, { field: "industry", object: "companies" });
    const afterDelete = await read(fixture.workspace);
    assert.deepEqual(sectionOf(afterDelete, FIELDS).options, { fields: [name?.id] });
    await assert.rejects(
      saveForEveryone(fixture.workspace, {
        ...record("companies"),
        ops: [{ id: FIELDS, op: "configure", options: { fields: ["nope"] } }],
      }),
      hasCode("BAD_REQUEST", /^ops\[0\] \(configure\): fields: Companies has no field "nope"/u),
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
        `ops[0] (hide): "test-pages/nowhere" isn't a section of the home page. Its sections: test-pages/objects, ws-youspot/today.`,
      ),
    );
  });

  test("a read key can't change layouts, a write key not everyone's", async () => {
    const keyClient = (scope: "read" | "write") =>
      routerClientFor(testKeyPrincipal(fixture, scope));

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
      fixture.workspaceId,
      "CREATE TABLE notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)",
    );
    const { object: notes } = await getObject(fixture.workspace, "notes");
    await db
      .update(objects)
      .set({ keyColumns: null })
      .where(and(eq(objects.workspaceId, fixture.workspaceId), eq(objects.id, notes.id)));
    await assert.rejects(
      read(fixture.workspace, "notes"),
      hasCode(
        "BAD_REQUEST",
        "Notes has no key, so its records can be listed but not opened or changed until an owner or admin sets one.",
      ),
    );
  });

  test("a member's layers go with their membership; an object's with the object", async () => {
    const layersOf = async (userId: string) => {
      const rows = await db
        .select({ id: layers.id })
        .from(layers)
        .where(and(eq(layers.workspaceId, fixture.workspaceId), eq(layers.userId, userId)));

      return rows.length;
    };

    assert.ok((await layersOf(memberId)) > 0);
    await removeMember(fixture.workspace, `${memberId}@example.com`);
    assert.equal(await layersOf(memberId), 0);

    const leaverId = await addMember(fixture.workspaceId, "member", "Leo");

    const leaver = sessionWorkspace({ id: leaverId, name: "Leo" }, fixture.workspaceId, "member");

    await update(leaver, { ops: [{ id: "test-pages/objects", op: "hide" }], surface: "home" });
    assert.equal(await layersOf(leaverId), 1);
    await leaveWorkspace(leaver);
    assert.equal(await layersOf(leaverId), 0);

    await alterSalesSample(
      fixture.workspaceId,
      "CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)",
    );
    const { object: projects } = await getObject(fixture.workspace, "projects");
    await saveForEveryone(fixture.workspace, {
      ...record("projects"),
      ops: [{ id: RELATED, op: "hide" }],
    });
    await db.delete(objects).where(eq(objects.id, projects.id));

    const left = await db
      .select({ id: layers.id })
      .from(layers)
      .where(and(eq(layers.workspaceId, fixture.workspaceId), eq(layers.objectId, projects.id)));

    assert.deepEqual(left, []);
  });
});
