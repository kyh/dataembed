import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { DescribedAction } from "@repo/contract/workspace/describe-schema";
import { db } from "@repo/db/drizzle-client";
import { and, eq } from "@repo/db";
import { crmObject, pluginInstallation } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import type { AgentApi } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability";
import { describeWorkspace } from "../crm/describe";
import { getObject } from "../crm/objects";
import { listRecords } from "../crm/records";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addSalesColumn,
  apiKeyWorkspace,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createPluginContext } from "./context";
import { loadInstallation } from "./installation-store";
import { createPluginRegistry } from "./registry";
import {
  collectPluginInstructions,
  getPluginInfo,
  listPluginActions,
  listPlugins,
  runPluginAction,
  setPluginEnabled,
  updatePluginSettings,
} from "./runtime";
import { createRecord } from "../testing/records";

const refusedAs = (title: string) => (error: Error) =>
  hasCode("BAD_REQUEST")(error) && error.message.startsWith(`${title}: `);

/** Of the starter objects only companies has a long text field, so typed actions show there alone. */
const SCORED_TYPE = "long_text";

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

const testKit = definePluginServer(manifest, (api) => {
  api.actions.register({
    description: "Echoes its input with the plugin's view of the workspace.",
    execute: ({ ctx, input }) =>
      Promise.resolve({
        data: { greeting: ctx.settings.greeting, text: input.text },
        kind: "result",
        message: "Echoed",
      }),
    icon: "repeat",
    id: "echo",
    input: echoInput,
    target: "workspace",
    title: "Echo",
  });
  api.actions.register({
    description: "Reads the object's first record through the record service.",
    execute: async ({ ctx, target: { object } }) => {
      const page = await ctx.records.list({ limit: 1, object: object.id });
      return { data: page.rows[0]?.id ?? null, kind: "result" };
    },
    icon: "eye",
    id: "first",
    input: z.object({}),
    target: "object",
    title: "First",
  });
  api.actions.register({
    attributeTypes: [SCORED_TYPE],
    description: "Counts the target records.",
    execute: ({ target: { object, recordIds } }) => {
      scoredOn.push(object.slug);
      return Promise.resolve({ data: recordIds.length, kind: "result" });
    },
    icon: "gauge",
    id: "score",
    input: z.object({}),
    target: "records",
    title: "Score",
  });
  api.actions.register({
    attributeTypes: [SCORED_TYPE],
    description: "Applies to long text attributes only.",
    execute: () => Promise.resolve({ kind: "result" }),
    icon: "columns",
    id: "column-tool",
    input: z.object({}),
    target: "attribute",
    title: "Column tool",
  });
  api.actions.register({
    agent: false,
    description: "Fails with a multi-line error.",
    execute: () => Promise.reject(new Error("Boom happened\n    at secret/stack.ts:1")),
    icon: "bomb",
    id: "explode",
    input: z.object({}),
    target: "workspace",
    title: "Explode",
  });
  api.instructions.contribute(({ ctx }) =>
    Promise.resolve(`Greet with ${ctx.settings.greeting}. ${"x".repeat(5000)}`),
  );
});

const registry = createPluginRegistry([manifest], { "test-kit": testKit });
const options = { registry };
const noJobs: AgentApi = {
  startJob: () => Promise.reject(new Error("These plugins start no jobs.")),
};

/** A core plugin's field type: only core plugins declare field types. */
const typesManifest = definePluginManifest({
  category: "data",
  contributes: {
    fieldTypes: [
      {
        description: "A score",
        filterVariant: "number",
        icon: "star",
        id: "score",
        label: "Score",
        storage: { column: "numeric" },
      },
    ],
  },
  description: "Declares a field type.",
  icon: "star",
  id: "types-kit",
  name: "Types kit",
  tier: "core",
});
const typesOptions = {
  registry: createPluginRegistry([typesManifest], {
    "types-kit": definePluginServer(typesManifest, (api) => api.fieldTypes.bind("score", {})),
  }),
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

const capabilityKit = definePluginServer(capabilityManifest, (api) => {
  api.actions.register({
    description: "Adds records to the object.",
    execute: ({ target }) => {
      insertedInto.push(target.object.slug);
      return Promise.resolve({ kind: "result" });
    },
    icon: "plus",
    id: "add-records",
    input: z.object({}),
    requires: ["insert"],
    target: "object",
    title: "Add records",
  });
});
const capabilityOptions = {
  registry: createPluginRegistry([capabilityManifest], { "capability-kit": capabilityKit }),
};

const aiManifest = definePluginManifest({
  category: "ai",
  description: "Needs AI on the deployment.",
  icon: "box",
  id: "ai-kit",
  name: "AI kit",
  requiresAi: true,
  tier: "default",
});
const aiOptions = {
  registry: createPluginRegistry([aiManifest], {
    "ai-kit": definePluginServer(aiManifest, (api) => {
      api.actions.register({
        description: "Does nothing.",
        execute: () => Promise.resolve({ kind: "result" }),
        icon: "box",
        id: "ping",
        input: z.object({}),
        target: "workspace",
        title: "Ping",
      });
    }),
  }),
};

describe("plugin runtime", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;

  const update = (settings: Record<string, string | number | boolean | null>) =>
    updatePluginSettings(fixture.workspace, { pluginId: "test-kit", settings }, options);
  const nameId = () => companies.attributes.find((attribute) => attribute.slug === "name")?.id;
  const firstCompanyId = async () => {
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { [nameId() ?? ""]: "Runtime Co" },
    });
    return record.id;
  };

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    await addSalesColumn(fixture.organizationId, "companies", "score text", { type: SCORED_TYPE });
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("projects the plugin: its state, settings form, contributions", async () => {
    const [info] = await listPlugins(fixture.workspace, options);
    assert.ok(info);
    assert.equal(info.id, "test-kit");
    assert.equal(info.tier, "default");
    assert.deepEqual(info.status, { byDefault: true, state: "enabled" });
    assert.deepEqual(info.settings.values, { greeting: "hello", mode: "fast", retries: 2 });
    assert.equal(info.settings.schema.type, "object");
    const echo = info.actions.find((action) => action.id === "echo");
    assert.deepEqual(echo?.input.required, ["text"]);
    assert.doesNotThrow(() => jsonValueSchema.parse(info), "the DTO is plain JSON");
    assert.deepEqual(info.contributions, []);
    const types = await getPluginInfo(fixture.workspace, "types-kit", typesOptions);
    assert.deepEqual(
      types.contributions.map((contribution) => [contribution.kind, contribution.id]),
      [["fieldTypes", "score"]],
    );
  });

  test("validates settings with the manifest's schema, naming the setting's title", async () => {
    await assert.rejects(update({ unknown: "x" }), hasCode("BAD_REQUEST"));
    await assert.rejects(update({ retries: 9 }), refusedAs("Retries"));
    await assert.rejects(update({ greeting: "h".repeat(21) }), refusedAs("Greeting"));
    await assert.rejects(update({ retries: 2.5 }), refusedAs("Retries"));
    const whole = await update({ retries: 3 });
    assert.equal(whole.settings.values.retries, 3);
    await assert.rejects(update({ mode: "warp" }), hasCode("BAD_REQUEST"));
    await assert.rejects(update({ verbose: "yes" }), hasCode("BAD_REQUEST"));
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
    const row = await db.query.pluginInstallation.findFirst({
      where: { organizationId: fixture.organizationId, pluginId: "test-kit" },
    });
    assert.ok(row);
    assert.equal(row.enabled, null);
    const info = await getPluginInfo(fixture.workspace, "test-kit", options);
    assert.deepEqual(info.status, { byDefault: true, state: "enabled" });
  });

  test("a stored setting that no longer fits falls back, with one warning, keeping the rest", async (t) => {
    const warn = t.mock.method(console, "warn", () => null);
    await db
      .update(pluginInstallation)
      .set({ settings: { greeting: "hey", retries: "lots" } })
      .where(
        and(
          eq(pluginInstallation.organizationId, fixture.organizationId),
          eq(pluginInstallation.pluginId, "test-kit"),
        ),
      );
    for (const _ of [1, 2]) {
      const info = await getPluginInfo(fixture.workspace, "test-kit", options);
      assert.deepEqual(info.settings.values, { greeting: "hey", mode: "fast", retries: 2 });
    }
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
    const stayedOff = await loadInstallation(fixture.organizationId, "test-kit");
    assert.equal(stayedOff.enabled, false);
    const on = await setPluginEnabled(
      fixture.workspace,
      { enabled: true, pluginId: "test-kit" },
      options,
    );
    assert.deepEqual(on.status, { byDefault: false, state: "enabled" });
    const stayedOn = await loadInstallation(fixture.organizationId, "test-kit");
    assert.equal(stayedOn.enabled, true);
    await assert.rejects(
      setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "core-views" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message === "Table and chart views is built in and always on.",
    );
    const core = await db.query.pluginInstallation.findFirst({
      where: { organizationId: fixture.organizationId, pluginId: "core-views" },
    });
    assert.equal(core, undefined);
  });

  test("a plugin that needs AI says why it isn't ready while AI is off, and hides and refuses its actions", async () => {
    const info = await getPluginInfo(fixture.workspace, "ai-kit", aiOptions);
    assert.deepEqual(info.status, {
      byDefault: true,
      reason: AGENT_UNAVAILABLE_MESSAGE,
      state: "needs_configuration",
    });
    assert.deepEqual(await listPluginActions(fixture.workspace, {}, aiOptions), []);
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "ping", input: {}, pluginId: "ai-kit", target: {} },
        noJobs,
        aiOptions,
      ),
      hasCode("PRECONDITION_FAILED", AGENT_UNAVAILABLE_MESSAGE),
    );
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
    const run = (input: Parameters<typeof runPluginAction>[1]) =>
      runPluginAction(fixture.workspace, input, noJobs, options);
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
    const nameAttribute = nameId() ?? "";
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { attributeId: nameAttribute, object: "companies" },
      }),
      /doesn't apply to Name/u,
    );
    const people = await getObject(fixture.workspace, "people");
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { attributeId: people.attributes[0]?.id ?? "", object: "companies" },
      }),
      /has no attribute/u,
    );
    const scored = scoredOn.length;
    for (const recordIds of [undefined, []]) {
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
    }
    assert.equal(scoredOn.length, scored, "execute never ran");
    await assert.rejects(
      run({
        actionId: "column-tool",
        input: {},
        pluginId: "test-kit",
        target: { attributeId: nameAttribute, object: "companies", recordIds: ["1"] },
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
    await assert.rejects(
      run({
        actionId: "score",
        input: {},
        pluginId: "test-kit",
        target: { object: "people", recordIds: ["1"] },
      }),
      hasCode("BAD_REQUEST", '"Score" doesn\'t apply to People.'),
    );
  });

  test("reads through the record service with the caller's scope", async () => {
    const {
      rows: [first],
    } = await listRecords(fixture.workspace, { limit: 1, object: "companies" });
    const result = await runPluginAction(
      apiKeyWorkspace(fixture.organizationId, "read"),
      { actionId: "first", input: {}, pluginId: "test-kit", target: { object: "companies" } },
      noJobs,
      options,
    );
    assert.deepEqual(result, { data: first?.id ?? null, kind: "result", message: null });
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

  test("lists actions per object or workspace, for enabled and ready plugins", async () => {
    const ids = async (object?: string, workspace = fixture.workspace) => {
      const actions = await listPluginActions(workspace, { object }, options);
      return actions.map((action) => action.id);
    };
    assert.deepEqual(await ids(), ["echo", "explode"]);
    // Anyone but a person signed in sees only the actions offered to agents.
    const key = apiKeyWorkspace(fixture.organizationId, "write");
    assert.deepEqual(await ids(undefined, key), ["echo"]);
    assert.deepEqual(await ids("companies"), ["first", "score", "column-tool"]);
    assert.deepEqual(await ids("people"), ["first"]);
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

  test("workspace_describe offers each object the actions listed for it, from the objects it read", async () => {
    const described = await describeWorkspace(fixture.workspace, {}, options);
    const lists = await Promise.all(
      described.objects.map(({ slug }) =>
        listPluginActions(fixture.workspace, { object: slug }, options),
      ),
    );
    // What listing each object's actions on its own says, merged as the description merges it.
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
    // Typed actions only where an attribute of their type is: on companies.
    assert.deepEqual(expected.get("score"), ["companies"]);
    assert.deepEqual(expected.get("column-tool"), ["companies"]);
    assert.ok(expected.get("first")?.includes("people"));
    // One object described is offered its own actions.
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
    const addTo = (object: string) =>
      runPluginAction(
        fixture.workspace,
        { actionId: "add-records", input: {}, pluginId: "capability-kit", target: { object } },
        noJobs,
        capabilityOptions,
      );
    assert.deepEqual(await ids("people"), ["add-records"]);
    const people = await getObject(fixture.workspace, "people");
    // People stops accepting new records (as an imported table without INSERT would).
    await db.update(crmObject).set({ canInsert: false }).where(eq(crmObject.id, people.object.id));
    try {
      assert.deepEqual(await ids("people"), []);
      await assert.rejects(
        addTo("people"),
        hasCode("FORBIDDEN", /^Records of People can't be created\. .*\badd\b/u),
      );
      assert.deepEqual(insertedInto, [], "execute never ran");
    } finally {
      await db.update(crmObject).set({ canInsert: true }).where(eq(crmObject.id, people.object.id));
    }
    await addTo("people");
    assert.deepEqual(insertedInto, ["people"]);
  });

  test("an action kept from agents is refused to them, whatever their scope", async () => {
    const key = apiKeyWorkspace(fixture.organizationId, "admin");
    await assert.rejects(
      runPluginAction(
        key,
        { actionId: "explode", input: {}, pluginId: "test-kit", target: {} },
        noJobs,
        options,
      ),
      (error: Error) =>
        hasCode("FORBIDDEN")(error) &&
        error.message === '"Explode" can only be run from the app, not by an agent.',
    );
  });

  test("collects copilot instructions from enabled plugins, cut to 4,000 characters", async () => {
    const text = await collectPluginInstructions(fixture.workspace, options);
    assert.match(text, /^## Test kit\n\nGreet with hi\. x+…$/u);
    assert.equal(text.length, "## Test kit\n\n".length + 4000);
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "test-kit" }, options);
    assert.equal(await collectPluginInstructions(fixture.workspace, options), "");
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "test-kit" }, options);
  });

  test("a plugin context lists records with its starter's scope", async () => {
    const plugin = registry.plugins.get("test-kit");
    assert.ok(plugin);
    const contextFor = async (scope: Scope) =>
      createPluginContext({
        agent: noJobs,
        initiator: apiKeyWorkspace(fixture.organizationId, scope),
        installation: await loadInstallation(fixture.organizationId, plugin.manifest.id),
        plugin,
        signal: AbortSignal.timeout(30_000),
      });
    const reader = await contextFor("read");
    const page = await reader.records.list({ limit: 1, object: "companies" });
    assert.ok(page.rows.length > 0);
  });

  test("a context loads an object once", async () => {
    const plugin = registry.plugins.get("test-kit");
    assert.ok(plugin);
    const ctx = createPluginContext({
      agent: noJobs,
      initiator: fixture.workspace,
      installation: await loadInstallation(fixture.organizationId, plugin.manifest.id),
      plugin,
      signal: AbortSignal.timeout(30_000),
    });
    const fields = async () => {
      const { rows } = await ctx.records.list({ limit: 1, object: "people" });
      return Object.keys(rows[0]?.values ?? {});
    };
    const loaded = await fields();
    assert.ok(loaded.length > 0);
    // A field added elsewhere meanwhile: the context keeps the rows it loaded.
    await addSalesColumn(fixture.organizationId, "people", "added_elsewhere text");
    assert.deepEqual(await fields(), loaded);
  });
});
