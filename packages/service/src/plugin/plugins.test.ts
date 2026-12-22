import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { DescribedAction } from "@repo/contract/workspace/describe-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects, pluginInstallations } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import type { AgentApi } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { getObject } from "../object/objects.ts";
import { listRecords } from "../record/record-reads.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { createRecord } from "../testing/records.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  testKeyWorkspace,
} from "../testing/workspace.fixture.ts";
import { describeWorkspace } from "../workspace/describe.ts";
import { pluginWorkspace } from "../workspace/workspace-context.ts";
import { loadInstallation } from "./installation-store.ts";
import { createPluginApis } from "./plugin-apis.ts";
import {
  getPlugin,
  listPluginActions,
  listPlugins,
  runPluginAction,
  setPluginEnabled,
  updatePluginSettings,
} from "./plugins.ts";
import { createPluginRegistry } from "./registry.ts";

const refusedAs = (title: string) => (error: Error) =>
  hasCode("BAD_REQUEST")(error) && error.message.startsWith(`${title}: `);

const manifest = definePluginManifest({
  category: "data",
  description: "Exercises the plugin runtime.",
  icon: "wrench",
  id: "test-kit",
  name: "Test kit",
  settings: z.object({
    greeting: z.string().max(20).default("hello").meta({ title: "Greeting" }),
    mode: z.enum(["fast", "slow"]).default("fast").meta({ title: "Mode" }),
    retries: z.number().int().min(0).max(5).default(2).meta({ title: "Retries" }),
    verbose: z.boolean().optional().meta({ title: "Verbose" }),
  }),
  tier: "default",
});

const echoInput = z.object({ text: z.string().min(1).describe("What to echo") });

const scoredOn: string[] = [];

const testKit = definePluginServer(manifest, {
  actions: {
    "column-tool": {
      description: "Changes its column.",
      execute: async () => await Promise.resolve({ kind: "result" }),
      icon: "table",
      input: z.object({}),
      requires: ["update"],
      target: "field",
      title: "Column tool",
    },
    echo: {
      description: "Echoes its input with the plugin's view of the workspace.",
      execute: async ({ ctx, input }) =>
        await Promise.resolve({
          data: { greeting: ctx.settings.greeting, text: input.text },
          kind: "result",
          message: "Echoed",
        }),
      icon: "list-restart",
      input: echoInput,
      target: "workspace",
      title: "Echo",
    },
    explode: {
      description: "Fails with a multi-line error.",
      execute: async () =>
        await Promise.reject(new Error("Boom happened\n    at secret/stack.ts:1")),
      icon: "zap",
      input: z.object({}),
      target: "workspace",
      title: "Explode",
    },
    first: {
      description: "Reads the object's first record through the record service.",
      execute: async ({ ctx, target: { object } }) => {
        const page = await ctx.records.list({ limit: 1, object: object.id });

        return { data: page.records[0]?.id ?? null, kind: "result" };
      },
      icon: "eye",
      input: z.object({}),
      target: "object",
      title: "First",
    },
    score: {
      description: "Counts the target records.",
      execute: async ({ target: { object, recordIds } }) => {
        scoredOn.push(object.slug);

        return await Promise.resolve({ data: recordIds.length, kind: "result" });
      },
      icon: "activity",
      input: z.object({}),
      target: "records",
      title: "Score",
    },
  },
});

const registry = createPluginRegistry([manifest], { "test-kit": testKit });
const options = { registry };

const noJobs: AgentApi = {
  startJob: async () => await Promise.reject(new Error("These plugins start no jobs.")),
};

const typesManifest = definePluginManifest({
  category: "views",
  contributes: {
    viewTypes: [
      {
        description: "A score board.",
        icon: "star",
        id: "score",
        options: z.object({}),
        title: "Score",
      },
    ],
  },
  description: "Declares a view type.",
  icon: "star",
  id: "types-kit",
  name: "Types kit",
  tier: "core",
});

const typesOptions = {
  registry: createPluginRegistry([typesManifest], { "types-kit": null }),
};

const offeredOn = (actions: readonly DescribedAction[] | undefined) =>
  new Map((actions ?? []).map((action) => [action.actionId, action.objects ?? []]));

const insertedInto: string[] = [];

const capabilityManifest = definePluginManifest({
  category: "data",
  description: "An action that adds records.",
  icon: "box",
  id: "capability-kit",
  name: "Capability kit",
  tier: "default",
});

const capabilityKit = definePluginServer(capabilityManifest, {
  actions: {
    "add-records": {
      description: "Adds records to the object.",
      execute: async ({ target }) => {
        insertedInto.push(target.object.slug);

        return await Promise.resolve({ kind: "result" });
      },
      icon: "sparkles",
      input: z.object({}),
      requires: ["create"],
      target: "object",
      title: "Add records",
    },
  },
});

const capabilityOptions = {
  registry: createPluginRegistry([capabilityManifest], { "capability-kit": capabilityKit }),
};

describe("plugin runtime", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectDetail;

  const update = async (settings: Record<string, string | number | boolean | null>) =>
    await updatePluginSettings(fixture.workspace, { pluginId: "test-kit", settings }, options);

  const nameId = () => companies.fields.find((field) => field.slug === "name")?.id;

  const firstCompanyId = async () => {
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { [nameId() ?? ""]: "Runtime Co" },
    });

    return record.id;
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesDemo(fixture.workspaceId);
    companies = await getObject(fixture.workspace, "companies");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("projects the plugin: its state, settings form, contributions", async () => {
    const [plugin] = await listPlugins(fixture.workspace, options);
    assert.ok(plugin);
    assert.equal(plugin.id, "test-kit");
    assert.equal(plugin.tier, "default");
    assert.deepEqual(plugin.status, { byDefault: true, state: "enabled" });
    assert.deepEqual(plugin.settings.values, { greeting: "hello", mode: "fast", retries: 2 });
    assert.equal(plugin.settings.schema.type, "object");
    const echo = plugin.actions.find((action) => action.id === "echo");
    assert.deepEqual(echo?.input.required, ["text"]);
    assert.doesNotThrow(() => jsonValueSchema.parse(plugin), "the DTO is plain JSON");
    assert.deepEqual(plugin.contributions, []);
    const types = await getPlugin(fixture.workspace, "types-kit", typesOptions);
    assert.deepEqual(
      types.contributions.map((contribution) => [contribution.kind, contribution.id]),
      [["viewTypes", "score"]],
    );
  });

  test("validates settings with the manifest's schema, naming the setting's title", async () => {
    await assert.rejects(update({ retries: 9 }), refusedAs("Retries"));
    const updated = await update({ greeting: "hi", retries: 4, verbose: true });
    assert.deepEqual(updated.settings.values, {
      greeting: "hi",
      mode: "fast",
      retries: 4,
      verbose: true,
    });
    const reset = await update({ retries: null });
    assert.equal(reset.settings.values.retries, 2);
  });

  test("saving settings leaves the plugin following its default: enabled stays NULL", async () => {
    const row = await db.query.pluginInstallations.findFirst({
      where: { pluginId: "test-kit", workspaceId: fixture.workspaceId },
    });

    assert.ok(row);
    assert.equal(row.enabled, null);
    const plugin = await getPlugin(fixture.workspace, "test-kit", options);
    assert.deepEqual(plugin.status, { byDefault: true, state: "enabled" });
  });

  test("a stored setting that no longer fits falls back, with one warning, keeping the rest", async (t) => {
    const warn = t.mock.method(console, "warn", () => null);
    await db
      .update(pluginInstallations)
      .set({ settings: { greeting: "hey", retries: "lots" } })
      .where(
        and(
          eq(pluginInstallations.workspaceId, fixture.workspaceId),
          eq(pluginInstallations.pluginId, "test-kit"),
        ),
      );

    await runInOrder([1, 2], async (_) => {
      const plugin = await getPlugin(fixture.workspace, "test-kit", options);
      assert.deepEqual(plugin.settings.values, { greeting: "hey", mode: "fast", retries: 2 });
    });

    assert.equal(warn.mock.callCount(), 1);
    await update({ greeting: "hi", retries: 4, verbose: true });
  });

  test("turning a plugin off and on stores the choice; a core plugin refuses", async () => {
    const off = await setPluginEnabled(
      fixture.workspace,
      { enabled: false, pluginId: "test-kit" },
      options,
    );

    assert.deepEqual(off.status, { state: "disabled" });
    const stayedOff = await loadInstallation(fixture.workspaceId, "test-kit");
    assert.equal(stayedOff.enabled, false);

    const on = await setPluginEnabled(
      fixture.workspace,
      { enabled: true, pluginId: "test-kit" },
      options,
    );

    assert.deepEqual(on.status, { byDefault: false, state: "enabled" });
    const stayedOn = await loadInstallation(fixture.workspaceId, "test-kit");
    assert.equal(stayedOn.enabled, true);
    await assert.rejects(
      setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "core-views" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message === "Table, chart and documents views is a core plugin, always on.",
    );

    const core = await db.query.pluginInstallations.findFirst({
      where: { pluginId: "core-views", workspaceId: fixture.workspaceId },
    });

    assert.equal(core, undefined);
  });

  test("runs an action with the plugin's context", async () => {
    const result = await runPluginAction(
      fixture.workspace,
      { actionId: "echo", input: { text: "hey" }, pluginId: "test-kit", target: {} },
      noJobs,
      options,
    );

    assert.deepEqual(result, {
      data: { greeting: "hi", text: "hey" },
      kind: "result",
      message: "Echoed",
    });
  });

  test("validates input and target, and refuses unknown actions", async () => {
    const run = async (input: Parameters<typeof runPluginAction>[1]) =>
      await runPluginAction(fixture.workspace, input, noJobs, options);

    await assert.rejects(
      run({ actionId: "echo", input: { text: "" }, pluginId: "test-kit", target: {} }),
      (error: Error) => {
        assert.ok(hasCode("BAD_REQUEST")(error));
        assert.match(error.message, /Invalid input for "Echo": text: /u);
        assert.ok("data" in error);
        assert.deepEqual(
          z.object({ issues: z.array(z.object({ path: z.array(z.string()) })) }).parse(error.data)
            .issues[0]?.path,
          ["text"],
        );

        return true;
      },
    );
    await assert.rejects(
      run({ actionId: "nope", input: {}, pluginId: "test-kit", target: {} }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      run({ actionId: "echo", input: {}, pluginId: "no-such-plugin", target: {} }),
      hasCode("NOT_FOUND"),
    );
    await assert.rejects(
      run({
        actionId: "first",
        input: {},
        pluginId: "test-kit",
        target: {},
      }),
      hasCode("BAD_REQUEST"),
    );
    const nameField = nameId() ?? "";
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { field: "id", object: "companies" },
      }),
      hasCode("BAD_REQUEST", /can't be changed, so "Column tool" can't run on it\.$/u),
    );
    const people = await getObject(fixture.workspace, "people");
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { field: people.fields[0]?.id ?? "", object: "companies" },
      }),
      /has no field/u,
    );
    const scored = scoredOn.length;

    await runInOrder([undefined, []], async (recordIds) => {
      await assert.rejects(
        run({
          actionId: "score",
          input: {},
          pluginId: "test-kit",
          target: { object: "companies", recordIds },
        }),
        hasCode(
          "BAD_REQUEST",
          /^Select the companies to run "Score" on: pass target\.recordIds\.$/u,
        ),
      );
    });

    assert.equal(scoredOn.length, scored, "execute never ran");
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { field: nameField, object: "companies", recordIds: ["1"] },
      }),
      hasCode("BAD_REQUEST", /takes no target\.recordIds\./u),
    );
    await assert.rejects(
      run({
        actionId: "echo",
        input: { text: "x" },
        pluginId: "test-kit",
        target: { object: "companies" },
      }),
      hasCode("BAD_REQUEST", /^"Echo" runs on the workspace and takes no target\.object\.$/u),
    );
  });

  test("reads through the record service with the caller's scope", async () => {
    const {
      records: [first],
    } = await listRecords(fixture.workspace, { limit: 1, object: "companies" });

    const result = await runPluginAction(
      testKeyWorkspace(fixture, "read"),
      { actionId: "first", input: {}, pluginId: "test-kit", target: { object: "companies" } },
      noJobs,
      options,
    );

    assert.deepEqual(result, { data: first?.id ?? null, kind: "result", message: null });
  });

  test("a read-only plugin can page, open and count the same records with the API's limits", async () => {
    const caller = pluginWorkspace(manifest, testKeyWorkspace(fixture, "read"));
    const { records } = createPluginApis(caller);
    const object = "companies";
    const page = await records.list({ object, limit: 1 });
    const [first] = page.records;

    assert.ok(first && page.nextCursor !== null);
    const next = await records.list({ object, cursor: page.nextCursor, limit: 1 });
    assert.ok(next.records[0] && next.records[0].id !== first.id);
    const detail = await records.get({ object, recordId: first.id });
    assert.equal(detail.record.id, first.id);
    const count = await records.aggregate({ object });
    assert.equal(count.groups.length, 1);
    assert.ok(Number(count.groups[0]?.values[0]) > 1);
    await assert.rejects(records.list({ object, limit: 201 }), z.ZodError);
  });

  test("an action on records gets each target once", async () => {
    const recordId = await firstCompanyId();

    const result = await runPluginAction(
      fixture.workspace,
      {
        actionId: "score",
        input: {},
        pluginId: "test-kit",
        target: { object: "companies", recordIds: [recordId, recordId] },
      },
      noJobs,
      options,
    );

    assert.deepEqual(result, { data: 1, kind: "result", message: null });
  });

  test("maps plugin failures to safe one-line errors", async () => {
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "explode", input: {}, pluginId: "test-kit", target: {} },
        noJobs,
        options,
      ),
      (error: Error) => {
        assert.ok(hasCode("INTERNAL_SERVER_ERROR")(error));
        assert.equal(error.message, "Test kit: Boom happened");

        return true;
      },
    );
  });

  test("lists actions per object or workspace, for enabled and ready plugins, to who may run them", async () => {
    const ids = async (object?: string, workspace = fixture.workspace) => {
      const actions = await listPluginActions(workspace, { object }, options);

      return actions.map((action) => action.id);
    };

    assert.deepEqual(await ids(), ["echo", "explode"]);
    assert.deepEqual(await ids("companies"), ["column-tool", "first", "score"]);
    assert.deepEqual(await ids("companies", testKeyWorkspace(fixture, "read")), []);
    assert.deepEqual(await ids(undefined, testKeyWorkspace(fixture, "read")), []);
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "test-kit" }, options);
    assert.deepEqual(await ids("companies"), []);
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "echo", input: { text: "x" }, pluginId: "test-kit", target: {} },
        noJobs,
        options,
      ),
      hasCode(
        "PRECONDITION_FAILED",
        "The Test kit plugin (test-kit) is turned off in this workspace: an admin can turn it on in Settings → Plugins.",
      ),
    );
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "test-kit" }, options);
  });

  test("workspaces_describe offers each object the actions listed for it, from the objects it read", async () => {
    const described = await describeWorkspace(fixture.workspace, {}, options);

    const lists = await Promise.all(
      described.objects.map(
        async ({ slug }) => await listPluginActions(fixture.workspace, { object: slug }, options),
      ),
    );

    const expected = new Map<string, readonly string[]>([
      ["echo", []],
      ["explode", []],
    ]);

    for (const [index, actions] of lists.entries()) {
      const slug = described.objects[index]?.slug ?? "";

      for (const action of actions) {
        expected.set(action.id, [...(expected.get(action.id) ?? []), slug]);
      }
    }

    assert.deepEqual(offeredOn(described.actions), expected);
    assert.ok(expected.get("first")?.includes("people") === true);
    const one = await describeWorkspace(fixture.workspace, { object: "companies" }, options);
    assert.deepEqual(
      offeredOn(one.actions),
      new Map([
        ["echo", []],
        ["explode", []],
        ["first", ["companies"]],
        ["score", ["companies"]],
        ["column-tool", ["companies"]],
      ]),
    );
  });

  test("an action that needs inserts isn't offered on, and is refused for, an object without them", async () => {
    const ids = async (object: string) => {
      const actions = await listPluginActions(fixture.workspace, { object }, capabilityOptions);

      return actions.map((action) => action.id);
    };

    const addTo = async (object: string) =>
      await runPluginAction(
        fixture.workspace,
        { actionId: "add-records", input: {}, pluginId: "capability-kit", target: { object } },
        noJobs,
        capabilityOptions,
      );

    assert.deepEqual(await ids("people"), ["add-records"]);
    const people = await getObject(fixture.workspace, "people");
    await db.update(objects).set({ insertGranted: false }).where(eq(objects.id, people.object.id));

    try {
      assert.deepEqual(await ids("people"), []);
      await assert.rejects(
        addTo("people"),
        hasCode("FORBIDDEN", /^Records of People can't be created\. .*\badd\b/u),
      );
      assert.deepEqual(insertedInto, [], "execute never ran");
    } finally {
      await db.update(objects).set({ insertGranted: true }).where(eq(objects.id, people.object.id));
    }

    await addTo("people");
    assert.deepEqual(insertedInto, ["people"]);
  });
});
