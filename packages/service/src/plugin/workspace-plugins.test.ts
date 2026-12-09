import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { workspacePluginManifestSchema } from "@repo/contract/plugin/workspace-plugin-schema";
import { and, eq, inArray, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, layers } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { listedPayload } from "../activity/activity.ts";
import { toolGuide } from "../mcp/instructions.ts";
import { sessionSkillsFor } from "../skill/skill-catalog.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { workspaceInstructions } from "./workspace-plugins.ts";

type Manifest = z.input<typeof workspacePluginManifestSchema>;

const manifestOf = (title: string, id = "ws-pipeline") =>
  ({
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
        place: "home",
        title,
      },
    ],
  }) satisfies Manifest;

const notes = (instructions: string, id = "ws-notes") =>
  ({
    description: "What agents should know here.",
    icon: "message-square-text",
    id,
    instructions,
    name: "Notes",
  }) satisfies Manifest;

const skilled = (
  skills: readonly { description?: string; id: string; scope?: "admin" | "read" | "write" }[],
  id = "ws-playbook",
  name = "Playbook",
) =>
  ({
    description: "How this team works.",
    icon: "list-checks",
    id,
    name,
    skills: skills.map((skill) => ({
      body: `# ${skill.id}\n\n1. Read the deals with records_list.`,
      description: `Do ${skill.id}.`,
      ...skill,
    })),
  }) satisfies Manifest;

const summaryOf = (title: string) => ({
  name: "Pipeline",
  panels: [{ id: "board", kind: "spec", place: "home", title }],
  templates: [],
  themes: [],
});

describe("workspace plugins", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId: string;

  const owner = () => sessionClientFor(fixture.userId);
  const member = () => sessionClientFor(memberId);
  const workspace = () => ({ workspace: fixture.slug });

  const titleFor = async (
    client: ReturnType<typeof sessionClientFor>,
    pluginId = "ws-pipeline",
  ) => {
    const { plugin } = await client.plugins.get({ ...workspace(), pluginId });
    assert.equal(plugin.origin, "workspace");

    return plugin.origin === "workspace" ? plugin.panels[0]?.title : undefined;
  };

  const workspaceIdsFor = async (client: ReturnType<typeof sessionClientFor>) => {
    const { plugins } = await client.plugins.list(workspace());

    return plugins
      .filter((plugin) => plugin.origin === "workspace" && plugin.version !== "built_in")
      .map((plugin) => plugin.id);
  };

  before(async () => {
    fixture = await createTestWorkspace("Owner");
    memberId = await addMember(fixture.workspaceId, "member", "Mia");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a plugin is its maker's own until saved for everyone", async () => {
    const created = await owner().plugins.create({ ...workspace(), manifest: manifestOf("Board") });
    assert.equal(created.plugin.version, "mine");
    assert.deepEqual(created.plugin.panels[0]?.body, { kind: "spec" });
    assert.deepEqual(await workspaceIdsFor(member()), []);
    await assert.rejects(
      member().plugins.get({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      owner().plugins.create({ ...workspace(), manifest: manifestOf("Again") }),
      hasCode("CONFLICT"),
    );

    const saved = await owner().plugins.saveForEveryone({
      ...workspace(),
      pluginId: "ws-pipeline",
    });

    assert.equal(saved.plugin.version, "everyone");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);
    assert.equal(await titleFor(member()), "Board");
  });

  test("built in plugins are every workspace's, changed only as a copy under an id of one's own", async () => {
    const { plugins } = await member().plugins.list(workspace());

    const builtIn = plugins.flatMap((plugin) =>
      plugin.origin === "workspace" && plugin.version === "built_in" ? [plugin.id] : [],
    );

    assert.deepEqual(builtIn, ["ws-query", "ws-today"]);

    const { plugin } = await member().plugins.get({ ...workspace(), pluginId: "ws-today" });
    assert.ok(plugin.origin === "workspace");
    assert.deepEqual(plugin.diagnostics, []);
    assert.deepEqual(
      plugin.templates.map(({ id }) => id),
      ["template"],
    );

    const copy = {
      description: plugin.description,
      icon: plugin.icon,
      id: "ws-today",
      name: plugin.name,
      panels: plugin.panels,
      templates: plugin.templates,
      themes: plugin.themes,
    };

    const builtInRef = { ...workspace(), pluginId: "ws-today" };

    await Promise.all([
      assert.rejects(
        member().plugins.create({ ...workspace(), manifest: copy }),
        hasCode("BAD_REQUEST"),
      ),
      assert.rejects(
        member().plugins.update({ ...workspace(), manifest: copy }),
        hasCode("BAD_REQUEST"),
      ),
      assert.rejects(member().plugins.reset(builtInRef), hasCode("BAD_REQUEST")),
      assert.rejects(owner().plugins.saveForEveryone(builtInRef), hasCode("BAD_REQUEST")),
      assert.rejects(owner().plugins.delete(builtInRef), hasCode("BAD_REQUEST")),
    ]);

    const mine = await owner().plugins.create({
      ...workspace(),
      manifest: { ...copy, id: "ws-my-spot", name: "My spot" },
    });

    assert.equal(mine.plugin.version, "mine");
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-my-spot" });
  });

  test("a member's own version shows over everyone's for them alone, until they reset it", async () => {
    const updated = await member().plugins.update({ ...workspace(), manifest: manifestOf("Mine") });
    assert.equal(updated.plugin.version, "mine_over_everyone");
    assert.equal(await titleFor(member()), "Mine");
    assert.equal(await titleFor(owner()), "Board");

    const reset = await member().plugins.reset({ ...workspace(), pluginId: "ws-pipeline" });
    assert.ok(reset.kind === "reverted", "everyone's shows again");
    assert.equal(reset.plugin.version, "everyone");
    assert.equal(await titleFor(member()), "Board");
  });

  test("a reset drops a plugin only its maker had", async () => {
    await member().plugins.create({ ...workspace(), manifest: manifestOf("Notes", "ws-notes") });
    const reset = await member().plugins.reset({ ...workspace(), pluginId: "ws-notes" });
    assert.equal(reset.kind, "removed");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);
  });

  test("a reset or a save for everyone is refused on everyone's version, over a stale own one too", async () => {
    const noneOwn = /You see everyone's version of ws-pipeline, with none of your own to/u;
    await assert.rejects(
      owner().plugins.reset({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("BAD_REQUEST", noneOwn),
    );
    await assert.rejects(
      owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("BAD_REQUEST", noneOwn),
    );

    await owner().plugins.create({ ...workspace(), manifest: manifestOf("First", "ws-moved") });
    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-moved" });
    await member().plugins.update({ ...workspace(), manifest: manifestOf("Mine", "ws-moved") });
    await owner().plugins.update({ ...workspace(), manifest: manifestOf("Second", "ws-moved") });
    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-moved" });
    const { plugin } = await member().plugins.get({ ...workspace(), pluginId: "ws-moved" });
    assert.ok(plugin.origin === "workspace");
    assert.equal(plugin.version, "everyone", "an own version over one everyone has since changed");
    assert.equal(await titleFor(member(), "ws-moved"), "Second");
    await assert.rejects(
      member().plugins.reset({ ...workspace(), pluginId: "ws-moved" }),
      hasCode("BAD_REQUEST", /everyone's version of ws-moved, with none of your own to reset/u),
    );
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-moved" });
  });

  test("saving for everyone and deleting are for owners and admins", async () => {
    await member().plugins.update({ ...workspace(), manifest: manifestOf("Mine") });
    await assert.rejects(
      member().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("FORBIDDEN"),
    );
    await assert.rejects(
      member().plugins.delete({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("FORBIDDEN"),
    );
    assert.equal(await titleFor(owner()), "Board");
    await member().plugins.reset({ ...workspace(), pluginId: "ws-pipeline" });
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
          place: "home",
          title: "Frame",
        },
      ],
    };

    await assert.rejects(
      owner().plugins.create({ ...workspace(), manifest: frame }),
      hasCode(
        "BAD_REQUEST",
        /panels\[0\]\.body\.calls\[1\]: views\.create is for owners and admins/u,
      ),
    );
    await assert.rejects(
      owner().plugins.update({ ...workspace(), manifest }),
      hasCode("NOT_FOUND", /No plugin ws-frame/u),
    );
    const misplaced = { ...manifestOf("Board"), panels: [{ ...frame.panels?.[0], place: "side" }] };
    await assert.rejects(
      owner().plugins.update({ ...workspace(), manifest: misplaced }),
      hasCode("BAD_REQUEST", /Pipeline can't work as written:\n- panels\[0\]\.place: /u),
    );
    assert.deepEqual(await workspaceIdsFor(owner()), ["ws-pipeline"]);
  });

  test("a change is undone from the activity log", async () => {
    const { activityIds } = await owner().plugins.update({
      ...workspace(),
      manifest: manifestOf("Renamed"),
    });

    assert.equal(activityIds.length, 1);
    assert.equal(await titleFor(owner()), "Renamed");

    const { entries } = await owner().activity.list({
      ...workspace(),
      kinds: ["layer_updated"],
      limit: 1,
    });

    assert.deepEqual(
      entries.map((entry) =>
        entry.kind === "layer_updated" && entry.cleared !== true ? entry.after : null,
      ),
      [{ manifest: { base: summaryOf("Board"), value: summaryOf("Renamed") } }],
      "the log lists a manifest's panels and themes, not their bodies",
    );
    await owner().activity.undo({ ...workspace(), activityIds });
    assert.equal(await titleFor(owner()), "Board");
  });

  test("a list cuts a frame's HTML from the logged manifest in the database; undo reads it whole", async () => {
    const html = `<p>${"x".repeat(200_000)}</p>`;

    const { activityIds } = await owner().plugins.create({
      ...workspace(),
      manifest: {
        ...manifestOf("Framed", "ws-framed"),
        panels: [
          {
            body: { calls: [], html, kind: "frame" },
            default: { order: 50 },
            icon: "chart-line",
            id: "board",
            place: "home",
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
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-framed" });
  });

  test("undo brings back no manifest that can't work now", async () => {
    await owner().plugins.create({ ...workspace(), manifest: manifestOf("Stale", "ws-stale") });

    const stale = {
      ...manifestOf("Stale", "ws-stale"),
      panels: [
        {
          body: { calls: ["views.create"], html: "<p>Hi</p>", kind: "frame" },
          icon: "layers",
          id: "board",
          place: "home",
          title: "Stale",
        },
      ],
    };

    await db
      .update(layers)
      .set({ entries: { manifest: { value: stale } } })
      .where(
        and(
          eq(layers.workspaceId, fixture.workspaceId),
          eq(layers.pluginId, "ws-stale"),
          eq(layers.userId, fixture.userId),
        ),
      );

    const { activityIds } = await owner().plugins.update({
      ...workspace(),
      manifest: manifestOf("Fresh", "ws-stale"),
    });

    await assert.rejects(
      owner().activity.undo({ ...workspace(), activityIds }),
      hasCode("BAD_REQUEST", /views\.create is for owners and admins/u),
    );
    assert.equal(await titleFor(owner(), "ws-stale"), "Fresh");
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-stale" });
  });

  test("a delete is final: undo brings back no change made before it", async () => {
    const created = await owner().plugins.create({
      ...workspace(),
      manifest: manifestOf("Two", "ws-two"),
    });

    const saved = await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-two" });
    assert.equal(saved.activityIds.length, 2);

    const mine = await member().plugins.update({
      ...workspace(),
      manifest: manifestOf("Mia's", "ws-two"),
    });

    await owner().plugins.delete({ ...workspace(), pluginId: "ws-two" });
    const deletes = await member().activity.list({ ...workspace(), kinds: ["plugin_deleted"] });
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
      owner().activity.undo({ ...workspace(), activityIds: [logged.id] }),
      hasCode("BAD_REQUEST", /can't be brought back/u),
    );

    const deleted = /Its plugin was deleted since/u;
    await assert.rejects(
      owner().activity.undo({ ...workspace(), activityIds: saved.activityIds }),
      hasCode("CONFLICT", deleted),
    );
    await assert.rejects(
      member().activity.undo({ ...workspace(), activityIds: mine.activityIds }),
      hasCode("CONFLICT", deleted),
    );
    const { entries } = await owner().activity.list({ ...workspace(), kinds: ["layer_updated"] });
    const madeBefore = new Set([...created.activityIds, ...saved.activityIds]);
    assert.deepEqual(
      entries.filter((entry) => madeBefore.has(entry.id)).map((entry) => entry.undo),
      [...madeBefore].map(() => ({
        code: "plugin_deleted",
        reason: "Its plugin was deleted since, and a delete is final.",
        state: "refused",
      })),
    );

    await owner().plugins.create({ ...workspace(), manifest: manifestOf("Again", "ws-two") });
    await assert.rejects(
      owner().activity.undo({ ...workspace(), activityIds: saved.activityIds }),
      hasCode("CONFLICT", deleted),
      "a plugin made again by its id is another plugin",
    );
    assert.equal(await titleFor(owner(), "ws-two"), "Again");
    assert.deepEqual(await workspaceIdsFor(member()), ["ws-pipeline"]);

    const everyones = await db
      .select({ id: layers.id })
      .from(layers)
      .where(
        and(
          eq(layers.workspaceId, fixture.workspaceId),
          eq(layers.pluginId, "ws-two"),
          isNull(layers.userId),
        ),
      );

    assert.deepEqual(everyones, [], "a refused undo leaves no layer behind");
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-two" });
  });

  test("deleting one only its deleter had is final for a save for everyone it undid", async () => {
    await owner().plugins.create({ ...workspace(), manifest: manifestOf("Redo", "ws-redo") });
    const saved = await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-redo" });

    const undone = await owner().activity.undo({
      ...workspace(),
      activityIds: saved.activityIds,
    });

    await owner().plugins.delete({ ...workspace(), pluginId: "ws-redo" });

    await assert.rejects(
      owner().activity.undo({ ...workspace(), activityIds: undone.activityIds }),
      hasCode("CONFLICT", /deleted since/u),
    );
    const { entries } = await owner().activity.list({ ...workspace(), kinds: ["layer_updated"] });
    const redo = new Set(undone.activityIds);
    assert.deepEqual(
      entries.filter((entry) => redo.has(entry.id)).map((entry) => entry.undo),
      undone.activityIds.map(() => ({
        code: "plugin_deleted",
        reason: "Its plugin was deleted since, and a delete is final.",
        state: "refused",
      })),
    );

    const left = await db
      .select({ id: layers.id })
      .from(layers)
      .where(and(eq(layers.workspaceId, fixture.workspaceId), eq(layers.pluginId, "ws-redo")));

    assert.deepEqual(left, []);

    const listed = await workspaceIdsFor(member());
    assert.ok(!listed.includes("ws-redo"));
  });

  test("a delete is logged by everyone's name; one only its deleter had, for them alone", async () => {
    await owner().plugins.create({
      ...workspace(),
      manifest: { ...manifestOf("Plan", "ws-secret"), name: "Secret reorg plan" },
    });
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-secret" });
    await owner().plugins.create({ ...workspace(), manifest: manifestOf("Shared", "ws-shared") });
    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-shared" });
    await owner().plugins.update({
      ...workspace(),
      manifest: { ...manifestOf("Mine", "ws-shared"), name: "Owner's draft" },
    });
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-shared" });

    const deletesFor = async (client: ReturnType<typeof sessionClientFor>) => {
      const { entries } = await client.activity.list({ ...workspace(), kinds: ["plugin_deleted"] });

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
    await member().plugins.create({ ...workspace(), manifest: manifestOf("Mia's", "ws-twin") });

    const edited = await member().plugins.update({
      ...workspace(),
      manifest: manifestOf("Mia's, edited", "ws-twin"),
    });

    const created = await owner().plugins.create({
      ...workspace(),
      manifest: manifestOf("Owner's", "ws-twin"),
    });

    assert.equal(created.plugin.version, "mine");
    assert.deepEqual(await owner().plugins.delete({ ...workspace(), pluginId: "ws-twin" }), {
      deleted: true,
    });
    const ownersLeft = await workspaceIdsFor(owner());
    assert.ok(!ownersLeft.includes("ws-twin"));
    assert.equal(await titleFor(member(), "ws-twin"), "Mia's, edited");
    await member().activity.undo({ ...workspace(), activityIds: edited.activityIds });
    assert.equal(await titleFor(member(), "ws-twin"), "Mia's");
    await member().plugins.reset({ ...workspace(), pluginId: "ws-twin" });
  });

  test("deleting one only its deleter had keeps another admin's undo of a save for everyone", async () => {
    const admin = sessionClientFor(await addMember(fixture.workspaceId, "admin", "Ada"));
    await admin.plugins.create({ ...workspace(), manifest: manifestOf("Ada's", "ws-kin") });
    const saved = await admin.plugins.saveForEveryone({ ...workspace(), pluginId: "ws-kin" });

    const undone = await admin.activity.undo({
      ...workspace(),
      activityIds: saved.activityIds,
    });

    const created = await owner().plugins.create({
      ...workspace(),
      manifest: manifestOf("Owner's", "ws-kin"),
    });

    assert.equal(created.plugin.version, "mine");
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-kin" });
    await admin.activity.undo({ ...workspace(), activityIds: undone.activityIds });
    assert.equal(await titleFor(owner(), "ws-kin"), "Ada's");
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-kin" });
  });

  test("a delete takes every member's version with it", async () => {
    await member().plugins.update({ ...workspace(), manifest: manifestOf("Mine") });
    assert.deepEqual(await owner().plugins.delete({ ...workspace(), pluginId: "ws-pipeline" }), {
      deleted: true,
    });
    assert.deepEqual(await workspaceIdsFor(member()), []);
    assert.deepEqual(await workspaceIdsFor(owner()), []);
    await assert.rejects(
      owner().plugins.delete({ ...workspace(), pluginId: "ws-pipeline" }),
      hasCode("NOT_FOUND"),
    );
  });

  test("instructions reach each person's sessions as their layers resolve them, cut to 4,000 characters in all", async () => {
    const reader = (userId: string) => ({ userId, workspaceId: fixture.workspaceId });

    const created = await owner().plugins.create({ ...workspace(), manifest: notes("In EUR.") });
    assert.equal(created.plugin.instructions, "In EUR.");
    assert.equal(await workspaceInstructions(reader(memberId)), "", "only its maker's, so far");
    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-notes" });
    assert.equal(await workspaceInstructions(reader(memberId)), "## Notes\n\nIn EUR.");

    await member().plugins.update({ ...workspace(), manifest: notes("In EUR. Be brief.") });
    assert.equal(await workspaceInstructions(reader(memberId)), "## Notes\n\nIn EUR. Be brief.");
    assert.equal(await workspaceInstructions(reader(fixture.userId)), "## Notes\n\nIn EUR.");

    await member().plugins.create({ ...workspace(), manifest: notes("y".repeat(2000), "ws-long") });
    await member().plugins.create({
      ...workspace(),
      manifest: notes("z".repeat(2000), "ws-longer"),
    });
    const capped = await workspaceInstructions(reader(memberId));
    assert.equal(capped.length, 4000);
    assert.ok(capped.startsWith("## Notes\n\nIn EUR. Be brief.\n\n## Notes\n\nyy"));
    assert.ok(capped.endsWith("z…"));

    await assert.rejects(
      owner().plugins.create({ ...workspace(), manifest: notes("x".repeat(2001), "ws-over") }),
      hasCode("BAD_REQUEST"),
    );

    await Promise.all(
      ["ws-long", "ws-longer"].map(
        async (pluginId) => await member().plugins.reset({ ...workspace(), pluginId }),
      ),
    );

    await owner().plugins.delete({ ...workspace(), pluginId: "ws-notes" });
  });

  test("skills reach each person's sessions as their layers resolve them, within the credential's scope, the first owner of a name keeping it", async () => {
    const reader = (userId: string, scope: "admin" | "read" | "write" = "write") => ({
      agentSession: null,
      scope,
      userId,
      workspaceId: fixture.workspaceId,
    });

    const namesFor = async (userId: string, scope?: "admin" | "read" | "write") => {
      const skills = await sessionSkillsFor(reader(userId, scope));

      return skills.map(({ name }) => name);
    };

    const created = await owner().plugins.create({
      ...workspace(),
      manifest: skilled([{ id: "weekly-review", scope: "read" }, { id: "close-quarter" }]),
    });

    assert.deepEqual(created.plugin.skills, [
      { description: "Do weekly-review.", id: "weekly-review", scope: "read" },
      { description: "Do close-quarter.", id: "close-quarter", scope: "write" },
    ]);

    const ownersNames = await namesFor(fixture.userId);
    const membersNames = await namesFor(memberId);
    assert.ok(ownersNames.includes("close-quarter"));
    assert.ok(!membersNames.includes("weekly-review"), "only its maker's, so far");

    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-playbook" });
    const readNames = await namesFor(memberId, "read");
    assert.deepEqual(
      readNames.filter((name) => !name.startsWith("pipeline")),
      ["weekly-review"],
      "a read key gets no write skill",
    );

    const membersSkills = await sessionSkillsFor(reader(memberId));

    const guide = toolGuide(
      { ...reader(memberId), actor: { id: "k", kind: "api_key", name: "Key" }, role: "member" },
      membersSkills,
    );

    assert.match(guide, /Skills, [^\n]*weekly-review, close-quarter\./u);

    const detail = await owner().plugins.get({ ...workspace(), pluginId: "ws-playbook" });
    assert.equal(
      detail.plugin.origin === "workspace" ? detail.plugin.skills[0]?.body : null,
      "# weekly-review\n\n1. Read the deals with records_list.",
    );

    await assert.rejects(
      member().plugins.create({
        ...workspace(),
        manifest: skilled([{ id: "pipeline-review" }], "ws-mine"),
      }),
      { message: /skills\[0\]\.id: The app has a skill named pipeline-review: pick another id/u },
    );

    await member().plugins.create({
      ...workspace(),
      manifest: skilled([{ id: "weekly-review" }, { id: "standup" }], "ws-mine", "Mine"),
    });
    const skills = await sessionSkillsFor(reader(memberId));
    assert.deepEqual(
      skills.filter(({ name }) => name === "weekly-review").map(({ scope }) => scope),
      ["read"],
      "the first plugin keeps the name",
    );
    assert.ok(skills.some(({ name }) => name === "standup"));

    const { plugin } = await member().plugins.get({ ...workspace(), pluginId: "ws-mine" });
    assert.deepEqual(plugin.origin === "workspace" ? plugin.diagnostics : null, [
      {
        message:
          "Playbook has a skill named weekly-review already, so agents get that one: rename this one",
        path: "skills[0].id",
      },
    ]);

    await member().plugins.reset({ ...workspace(), pluginId: "ws-mine" });
    await owner().plugins.delete({ ...workspace(), pluginId: "ws-playbook" });
  });
});
