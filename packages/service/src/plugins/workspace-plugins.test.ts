// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { workspacePluginManifestSchema } from "@repo/contract/plugin/workspace-plugin-schema";
import { and, eq, inArray, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, layer } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { listedPayload } from "../crm/activity";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { sessionClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

type Manifest = z.input<typeof workspacePluginManifestSchema>;

const manifestOf = (title: string, id = "ws-pipeline"): Manifest => ({
  description: "Open deals at a glance.",
  icon: "chart-line",
  id,
  name: "Pipeline",
  panels: [
    {
      body: { kind: "spec", spec: { root: { text: title, type: "heading" } } },
      default: { order: 50 },
      icon: "chart-line",
      id: "board",
      slot: "home.main",
      title,
    },
  ],
});

const summaryOf = (title: string) => ({
  name: "Pipeline",
  panels: [{ id: "board", kind: "spec", slot: "home.main", title }],
});

describe("workspace plugins", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId: string;

  const owner = () => sessionClientFor(fixture.userId);
  const member = () => sessionClientFor(memberId);
  const ws = () => ({ workspace: fixture.slug });

  const titleFor = async (
    client: ReturnType<typeof sessionClientFor>,
    pluginId = "ws-pipeline",
  ) => {
    const { plugin } = await client.plugins.get({ ...ws(), pluginId });
    assert.equal(plugin.origin, "workspace");
    return plugin.origin === "workspace" ? plugin.panels[0]?.title : undefined;
  };

  const workspaceIdsFor = async (client: ReturnType<typeof sessionClientFor>) => {
    const { plugins } = await client.plugins.list(ws());
    return plugins.filter((plugin) => plugin.origin === "workspace").map((plugin) => plugin.id);
  };

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    memberId = await addMember(fixture.organizationId, "member", "Mia");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a plugin is its maker's own until saved for everyone", async () => {
    const created = await owner().plugins.create({ ...ws(), manifest: manifestOf("Board") });
    assert.equal(created.plugin.version, "mine");
    assert.deepEqual(created.plugin.panels[0]?.body, { kind: "spec" });
    assert.deepEqual(await workspaceIdsFor(member()), []);
    await assert.rejects(
      member().plugins.get({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      owner().plugins.create({ ...ws(), manifest: manifestOf("Again") }),
      hasCode("CONFLICT"),
    );

    const saved = await owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-pipeline" });
    assert.equal(saved.plugin.version, "everyone");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);
    assert.equal(await titleFor(member()), "Board");
  });

  test("a member's own version shows over everyone's for them alone, until they reset it", async () => {
    const updated = await member().plugins.update({ ...ws(), manifest: manifestOf("Mine") });
    assert.equal(updated.plugin.version, "mine_over_everyone");
    assert.equal(await titleFor(member()), "Mine");
    assert.equal(await titleFor(owner()), "Board");

    const reset = await member().plugins.reset({ ...ws(), pluginId: "ws-pipeline" });
    assert.ok(reset.kind === "reverted", "everyone's shows again");
    assert.equal(reset.plugin.version, "everyone");
    assert.equal(await titleFor(member()), "Board");
  });

  test("a reset drops a plugin only its maker had", async () => {
    await member().plugins.create({ ...ws(), manifest: manifestOf("Notes", "ws-notes") });
    const reset = await member().plugins.reset({ ...ws(), pluginId: "ws-notes" });
    assert.equal(reset.kind, "removed");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);
  });

  test("a reset or a save for everyone is refused on everyone's version, over a stale own one too", async () => {
    const noneOwn = /You see everyone's version of ws-pipeline, with none of your own to/u;
    await assert.rejects(
      owner().plugins.reset({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("BAD_REQUEST", noneOwn),
    );
    await assert.rejects(
      owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("BAD_REQUEST", noneOwn),
    );

    await owner().plugins.create({ ...ws(), manifest: manifestOf("First", "ws-moved") });
    await owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-moved" });
    await member().plugins.update({ ...ws(), manifest: manifestOf("Mine", "ws-moved") });
    await owner().plugins.update({ ...ws(), manifest: manifestOf("Second", "ws-moved") });
    await owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-moved" });
    const { plugin } = await member().plugins.get({ ...ws(), pluginId: "ws-moved" });
    assert.ok(plugin.origin === "workspace");
    assert.equal(plugin.version, "everyone", "an own version over one everyone has since changed");
    assert.equal(await titleFor(member(), "ws-moved"), "Second");
    await assert.rejects(
      member().plugins.reset({ ...ws(), pluginId: "ws-moved" }),
      hasCode("BAD_REQUEST", /everyone's version of ws-moved, with none of your own to reset/u),
    );
    await owner().plugins.delete({ ...ws(), pluginId: "ws-moved" });
  });

  test("saving for everyone and deleting are for owners and admins", async () => {
    await member().plugins.update({ ...ws(), manifest: manifestOf("Mine") });
    await assert.rejects(
      member().plugins.saveForEveryone({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("FORBIDDEN"),
    );
    await assert.rejects(
      member().plugins.delete({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("FORBIDDEN"),
    );
    assert.equal(await titleFor(owner()), "Board");
    await member().plugins.reset({ ...ws(), pluginId: "ws-pipeline" });
  });

  test("a manifest that can't work is refused, each problem named where it is", async () => {
    const manifest = manifestOf("Frame", "ws-frame");
    const frame: Manifest = {
      ...manifest,
      panels: [
        {
          body: { calls: ["records.list", "views.create"], html: "<p>Hi</p>", kind: "frame" },
          icon: "layers",
          id: "frame",
          slot: "home.main",
          title: "Frame",
        },
      ],
    };
    await assert.rejects(
      owner().plugins.create({ ...ws(), manifest: frame }),
      hasCode(
        "BAD_REQUEST",
        /panels\[0\]\.body\.calls\[1\]: views\.create is for owners and admins/u,
      ),
    );
    await assert.rejects(
      owner().plugins.update({ ...ws(), manifest }),
      hasCode("NOT_FOUND", /No plugin ws-frame/u),
    );
    const misplaced = { ...manifestOf("Board"), panels: [{ ...frame.panels[0], slot: "side" }] };
    await assert.rejects(
      owner().plugins.update({ ...ws(), manifest: misplaced }),
      hasCode("BAD_REQUEST", /Pipeline can't work as written:\n- panels\[0\]\.slot: /u),
    );
    assert.deepEqual(await workspaceIdsFor(owner()), ["ws-pipeline"]);
  });

  test("a change is undone from the activity log", async () => {
    const { activityIds } = await owner().plugins.update({
      ...ws(),
      manifest: manifestOf("Renamed"),
    });
    assert.equal(activityIds.length, 1);
    assert.equal(await titleFor(owner()), "Renamed");
    const { entries } = await owner().activity.list({
      ...ws(),
      kinds: ["layer_updated"],
      limit: 1,
    });
    assert.deepEqual(
      entries.map((entry) =>
        entry.kind === "layer_updated" && entry.cleared !== true ? entry.after : null,
      ),
      [{ manifest: { base: summaryOf("Board"), value: summaryOf("Renamed") } }],
      "the log lists a manifest's panels, not their bodies",
    );
    await owner().activity.undo({ ...ws(), activityIds });
    assert.equal(await titleFor(owner()), "Board");
  });

  test("a list cuts a frame's HTML from the logged manifest in the database; undo reads it whole", async () => {
    const html = `<p>${"x".repeat(200_000)}</p>`;
    const { activityIds } = await owner().plugins.create({
      ...ws(),
      manifest: {
        ...manifestOf("Framed", "ws-framed"),
        panels: [
          {
            body: { calls: [], html, kind: "frame" },
            default: { order: 50 },
            icon: "chart-line",
            id: "board",
            slot: "home.main",
            title: "Framed",
          },
        ],
      },
    });
    const loggedBodies = z
      .object({
        after: z.object({
          manifest: z.object({
            value: z.object({
              panels: z.array(z.object({ body: z.record(z.string(), z.unknown()) })),
            }),
          }),
        }),
      })
      .transform((payload) => payload.after.manifest.value.panels.map((panel) => panel.body));
    const rows = await db
      .select({ listed: listedPayload, whole: activity.payload })
      .from(activity)
      .where(inArray(activity.id, activityIds));
    assert.deepEqual(
      rows.map((row) => loggedBodies.parse(row.listed)),
      [[{ kind: "frame" }]],
    );
    assert.deepEqual(
      rows.map((row) => loggedBodies.parse(row.whole)),
      [[{ calls: [], html, kind: "frame" }]],
    );
    await owner().plugins.delete({ ...ws(), pluginId: "ws-framed" });
  });

  test("undo brings back no manifest that can't work now", async () => {
    await owner().plugins.create({ ...ws(), manifest: manifestOf("Stale", "ws-stale") });
    const stale = {
      ...manifestOf("Stale", "ws-stale"),
      panels: [
        {
          body: { calls: ["views.create"], html: "<p>Hi</p>", kind: "frame" },
          icon: "layers",
          id: "board",
          slot: "home.main",
          title: "Stale",
        },
      ],
    };
    // What a manifest written before its call was withdrawn from panels looks like stored.
    await db
      .update(layer)
      .set({ fields: { manifest: { value: stale } } })
      .where(
        and(
          eq(layer.organizationId, fixture.organizationId),
          eq(layer.pluginId, "ws-stale"),
          eq(layer.userId, fixture.userId),
        ),
      );
    const { activityIds } = await owner().plugins.update({
      ...ws(),
      manifest: manifestOf("Fresh", "ws-stale"),
    });
    await assert.rejects(
      owner().activity.undo({ ...ws(), activityIds }),
      hasCode("BAD_REQUEST", /views\.create is for owners and admins/u),
    );
    assert.equal(await titleFor(owner(), "ws-stale"), "Fresh");
    await owner().plugins.delete({ ...ws(), pluginId: "ws-stale" });
  });

  test("a delete is final: undo brings back no change made before it", async () => {
    const created = await owner().plugins.create({
      ...ws(),
      manifest: manifestOf("Two", "ws-two"),
    });
    const saved = await owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-two" });
    assert.equal(saved.activityIds.length, 2);
    const mine = await member().plugins.update({
      ...ws(),
      manifest: manifestOf("Mia's", "ws-two"),
    });
    await owner().plugins.delete({ ...ws(), pluginId: "ws-two" });
    const deletes = await member().activity.list({ ...ws(), kinds: ["plugin_deleted"] });
    const [logged] = deletes.entries;
    assert.ok(logged?.kind === "plugin_deleted", "the delete is logged, for everyone to see");
    assert.deepEqual(
      [logged.name, logged.pluginId, logged.undo],
      [
        "Pipeline",
        "ws-two",
        { code: "final", reason: "A deleted plugin can't be brought back.", state: "refused" },
      ],
    );
    await assert.rejects(
      owner().activity.undo({ ...ws(), activityIds: [logged.id] }),
      hasCode("BAD_REQUEST", /can't be brought back/u),
    );

    const deleted = /Its plugin was deleted since/u;
    await assert.rejects(
      owner().activity.undo({ ...ws(), activityIds: saved.activityIds }),
      hasCode("CONFLICT", deleted),
    );
    await assert.rejects(
      member().activity.undo({ ...ws(), activityIds: mine.activityIds }),
      hasCode("CONFLICT", deleted),
    );
    const { entries } = await owner().activity.list({ ...ws(), kinds: ["layer_updated"] });
    const madeBefore = new Set([...created.activityIds, ...saved.activityIds]);
    assert.deepEqual(
      entries.filter((entry) => madeBefore.has(entry.id)).map((entry) => entry.undo),
      [...madeBefore].map(() => ({
        code: "plugin_deleted",
        reason: "Its plugin was deleted since, and a delete is final.",
        state: "refused",
      })),
    );

    await owner().plugins.create({ ...ws(), manifest: manifestOf("Again", "ws-two") });
    await assert.rejects(
      owner().activity.undo({ ...ws(), activityIds: saved.activityIds }),
      hasCode("CONFLICT", deleted),
      "a plugin made again by its id is another plugin",
    );
    assert.equal(await titleFor(owner(), "ws-two"), "Again");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);
    const everyones = await db
      .select({ id: layer.id })
      .from(layer)
      .where(
        and(
          eq(layer.organizationId, fixture.organizationId),
          eq(layer.pluginId, "ws-two"),
          isNull(layer.userId),
        ),
      );
    assert.deepEqual(everyones, [], "a refused undo leaves no layer behind");
    await owner().plugins.delete({ ...ws(), pluginId: "ws-two" });
  });

  test("a delete is logged by everyone's name; one only its deleter had, for them alone", async () => {
    await owner().plugins.create({
      ...ws(),
      manifest: { ...manifestOf("Plan", "ws-secret"), name: "Secret reorg plan" },
    });
    await owner().plugins.delete({ ...ws(), pluginId: "ws-secret" });
    await owner().plugins.create({ ...ws(), manifest: manifestOf("Shared", "ws-shared") });
    await owner().plugins.saveForEveryone({ ...ws(), pluginId: "ws-shared" });
    await owner().plugins.update({
      ...ws(),
      manifest: { ...manifestOf("Mine", "ws-shared"), name: "Owner's draft" },
    });
    await owner().plugins.delete({ ...ws(), pluginId: "ws-shared" });

    const deletesFor = async (client: ReturnType<typeof sessionClientFor>) => {
      const { entries } = await client.activity.list({ ...ws(), kinds: ["plugin_deleted"] });
      return entries.flatMap((entry) =>
        entry.kind === "plugin_deleted" && ["ws-secret", "ws-shared"].includes(entry.pluginId)
          ? [`${entry.pluginId}: ${entry.name} (${entry.audience})`]
          : [],
      );
    };
    assert.deepEqual(await deletesFor(owner()), [
      "ws-shared: Pipeline (everyone)",
      "ws-secret: Secret reorg plan (me)",
    ]);
    assert.deepEqual(await deletesFor(member()), ["ws-shared: Pipeline (everyone)"]);
  });

  test("deleting one only its deleter had leaves another member's own plugin of that id", async () => {
    await member().plugins.create({ ...ws(), manifest: manifestOf("Mia's", "ws-twin") });
    const edited = await member().plugins.update({
      ...ws(),
      manifest: manifestOf("Mia's, edited", "ws-twin"),
    });
    const created = await owner().plugins.create({
      ...ws(),
      manifest: manifestOf("Owner's", "ws-twin"),
    });
    assert.equal(created.plugin.version, "mine");
    assert.deepEqual(await owner().plugins.delete({ ...ws(), pluginId: "ws-twin" }), {
      deleted: true,
    });
    const ownersLeft = await workspaceIdsFor(owner());
    assert.ok(!ownersLeft.includes("ws-twin"));
    assert.equal(await titleFor(member(), "ws-twin"), "Mia's, edited");
    await member().activity.undo({ ...ws(), activityIds: edited.activityIds });
    assert.equal(await titleFor(member(), "ws-twin"), "Mia's");
    await member().plugins.reset({ ...ws(), pluginId: "ws-twin" });
  });

  test("a delete takes every member's version with it", async () => {
    await member().plugins.update({ ...ws(), manifest: manifestOf("Mine") });
    assert.deepEqual(await owner().plugins.delete({ ...ws(), pluginId: "ws-pipeline" }), {
      deleted: true,
    });
    assert.deepEqual(await workspaceIdsFor(member()), []);
    assert.deepEqual(await workspaceIdsFor(owner()), []);
    await assert.rejects(
      owner().plugins.delete({ ...ws(), pluginId: "ws-pipeline" }),
      hasCode("NOT_FOUND"),
    );
  });
});
