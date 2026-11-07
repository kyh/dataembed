import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { DescribedAction } from "@repo/contract/workspace/describe-schema";
import { db } from "@repo/db/drizzle-client";
import { and, eq } from "@repo/db";
import { crmObject, pluginInstallation, recordWriteIntent } from "@repo/db/drizzle-schema";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { createAttribute } from "../crm/attributes";
import { describeWorkspace } from "../crm/describe";
import { getObject } from "../crm/objects";
import { getRecord } from "../crm/records";
import { openSecret } from "../crypto/secret-box";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { waitFor } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  apiKeyWorkspace,
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import type { RunLogLevel } from "./context";
import { createPluginContext, warningLogEntry } from "./context";
import { dispatchWorkspaceEvent } from "./event-dispatch";
import { onWorkspaceEvent } from "./events";
import { loadInstallation } from "./installation-store";
import { createPluginKv } from "./plugin-kv";
import { pluginSecretsAad } from "./plugin-secrets";
import { createPluginRegistry } from "./registry";
import {
  collectPluginInstructions,
  getPluginInfo,
  listPluginActions,
  listPlugins,
  runPluginAction,
  setPluginEnabled,
  setPluginSecrets,
  updatePluginSettings,
} from "./runtime";
import { createRecord } from "../testing/records";

/** A BAD_REQUEST whose message names the setting by its title. */
const refusedAs = (title: string) => (error: Error) =>
  hasCode("BAD_REQUEST")(error) && error.message.startsWith(`${title}: `);

/**
 * The plugin runtime against a real workspace, with a test-only plugin: registry projection
 * (PluginInfo, JSON Schemas, no secrets), readiness, settings validation, secret encryption and
 * env fallback, action authorization and validation, method calls, instructions, kv and events.
 */
const AI_TYPE = "ai-enrich/ai";
const SECRET = "sk-test-do-not-leak-1234";
const ENV_KEY = "TEST_KIT_API_KEY";

const manifest = definePluginManifest({
  category: "data",
  contributes: {
    fieldTypes: [
      {
        config: z.object({ scale: z.number().int().default(10) }),
        description: "A score",
        filterVariant: "number",
        icon: "star",
        id: "score",
        label: "Score",
        storage: "overlay",
      },
    ],
  },
  description: "Exercises the plugin runtime.",
  icon: "wrench",
  id: "test-kit",
  name: "Test kit",
  requiresAnySecret: ["apiKey"],
  secrets: { apiKey: { description: "For tests", env: ENV_KEY, label: "Test kit key" } },
  settings: z.object({
    greeting: z.string().max(20).default("hello").meta({ title: "Greeting" }),
    mode: z.enum(["fast", "slow"]).default("fast").meta({ title: "Mode" }),
    retries: z.number().int().min(0).max(5).default(2).meta({ title: "Retries" }),
    verbose: z.boolean().optional().meta({ title: "Verbose" }),
  }),
  tier: "default",
});

const echoInput = z.object({ text: z.string().min(1).describe("What to echo") });
const renameInput = z.object({ name: z.string().min(1), recordId: z.string().min(1) });

const testKit = definePluginServer(manifest, (api) => {
  api.fieldTypes.bind("score", {});
  api.actions.register({
    description: "Echoes its input with the plugin's view of the workspace.",
    execute: async ({ ctx, input }) => ({
      data: {
        actor: ctx.actor.type,
        greeting: ctx.settings.greeting,
        key: await ctx.secrets.get("apiKey"),
        text: input.text,
        workspace: ctx.workspace.id,
      },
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
    description: "Renames a company through the record service.",
    execute: async ({ ctx, input, target }) => {
      const nameAttribute = target.attributes.find((attribute) => attribute.slug === "name");
      assert.ok(target.object && nameAttribute);
      const record = await ctx.records.update({
        object: target.object.id,
        recordId: input.recordId,
        values: { [nameAttribute.id]: input.name },
      });
      return { data: record.id, kind: "result" };
    },
    icon: "pencil",
    id: "rename",
    input: renameInput,
    target: "object",
    title: "Rename",
  });
  api.actions.register({
    attributeTypes: [AI_TYPE],
    description: "Scores the target cells, then marks them running without new provenance.",
    execute: async ({ ctx, target }) => {
      assert.ok(target.object && target.attribute);
      const cells = target.recordIds.map((recordId) => ({
        attributeId: target.attribute?.id ?? "",
        recordId,
      }));
      await ctx.records.setCells({
        cells: cells.map((cell) => ({
          ...cell,
          provenance: { evidence: "Because", model: "test-model" },
          status: "done" as const,
          value: "scored",
        })),
        object: target.object.id,
      });
      await ctx.records.setCells({
        cells: cells.map((cell) => ({ ...cell, error: null, status: "running" as const })),
        object: target.object.id,
      });
      return { data: cells.length, kind: "result" };
    },
    icon: "gauge",
    id: "score",
    input: z.object({}),
    target: "records",
    title: "Score",
  });
  api.actions.register({
    attributeTypes: [AI_TYPE],
    description: "Applies to AI attributes only.",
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
  api.events.on("record.created", async ({ ctx, event }) => {
    await ctx.kv.set("last-created", { actor: ctx.actor.type, recordId: event.recordId });
  });
});

const registry = createPluginRegistry([manifest], { "test-kit": testKit });
const options = { registry };

/** The refusal of plugin code whose starter lacks `scope`. */
const pluginLacks = (scope: Scope) =>
  hasCode(
    "FORBIDDEN",
    new RegExp(`^This plugin acts with the scopes of .* doesn't have .* \\(${scope}\\)\\.$`, "u"),
  );

/** Each action a workspace description tells, with the objects (slugs) it is offered on. */
const offeredOn = (actions: readonly DescribedAction[] | undefined) =>
  new Map((actions ?? []).map((action) => [action.actionId, action.objects ?? []]));

/** Objects a `requires: ["insert"]` action ran on. */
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
      insertedInto.push(target.object?.slug ?? "");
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

/** How often the status kit's readiness check ran; it throws when it does. */
let statusChecks = 0;
const statusManifest = definePluginManifest({
  category: "data",
  description: "A readiness check that fails.",
  icon: "box",
  id: "status-kit",
  name: "Status kit",
  tier: "default",
});
const statusOptions = {
  registry: createPluginRegistry([statusManifest], {
    "status-kit": definePluginServer(statusManifest, (api) => {
      api.status.check(() => {
        statusChecks += 1;
        return Promise.reject(new Error("The check ran"));
      });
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
  let aiAttributeId = "";
  let stopEvents: (() => void) | null = null;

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
    process.env[ENV_KEY] = "";
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    const attribute = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "Score it" } },
      label: "AI score",
      object: companies.object.id,
      type: AI_TYPE,
    });
    aiAttributeId = attribute.attribute.id;
    stopEvents = onWorkspaceEvent((event) => dispatchWorkspaceEvent(event, options));
  });

  after(async () => {
    stopEvents?.();
    process.env[ENV_KEY] = "";
    await fixture.remove();
    await closeTestPools();
  });

  test("projects the plugin: its state, settings form, secrets as flags, contributions", async () => {
    const [info] = await listPlugins(fixture.workspace, options);
    assert.ok(info);
    assert.equal(info.id, "test-kit");
    assert.deepEqual(
      [info.tier, info.state, info.followsDefault],
      ["default", "needs_configuration", true],
    );
    assert.deepEqual(info.settings.values, { greeting: "hello", mode: "fast", retries: 2 });
    assert.equal(info.settings.schema.type, "object");
    assert.deepEqual(info.secrets, [
      {
        description: "For tests",
        envFallback: false,
        isSet: false,
        key: "apiKey",
        label: "Test kit key",
      },
    ]);
    const echo = info.actions.find((action) => action.id === "echo");
    assert.deepEqual(echo?.input.required, ["text"]);
    assert.doesNotThrow(() => jsonValueSchema.parse(info), "the DTO is plain JSON");
    assert.deepEqual(
      info.contributions.map((contribution) => [contribution.kind, contribution.id]),
      [["fieldTypes", "test-kit/score"]],
    );
    const [score] = info.contributions;
    assert.equal(score?.kind === "fieldTypes" ? score.config?.type : null, "object");
  });

  test("is not ready until one of its required secrets is available", async () => {
    const before_ = await getPluginInfo(fixture.workspace, "test-kit", options);
    assert.equal(before_.state, "needs_configuration");
    assert.equal(before_.stateMessage, "Add Test kit key to use Test kit.");
    process.env[ENV_KEY] = "from-env";
    const withEnv = await getPluginInfo(fixture.workspace, "test-kit", options);
    assert.equal(withEnv.state, "enabled");
    assert.equal(withEnv.secrets[0]?.envFallback, true);
    assert.equal(withEnv.secrets[0]?.isSet, false);
    process.env[ENV_KEY] = "";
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
    assert.equal(info.followsDefault, true);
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
    assert.deepEqual([off.state, off.followsDefault], ["disabled", false]);
    const stayedOff = await loadInstallation(fixture.organizationId, "test-kit");
    assert.equal(stayedOff.enabled, false);
    const on = await setPluginEnabled(
      fixture.workspace,
      { enabled: true, pluginId: "test-kit" },
      options,
    );
    assert.deepEqual([on.state === "disabled", on.followsDefault], [false, false]);
    const stayedOn = await loadInstallation(fixture.organizationId, "test-kit");
    assert.equal(stayedOn.enabled, true);
    await assert.rejects(
      setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "core-views" }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) && error.message === "Table view is built in and always on.",
    );
    const core = await db.query.pluginInstallation.findFirst({
      where: { organizationId: fixture.organizationId, pluginId: "core-views" },
    });
    assert.equal(core, undefined);
  });

  test("a plugin that is off is disabled without a readiness check", async () => {
    const off = await setPluginEnabled(
      fixture.workspace,
      { enabled: false, pluginId: "status-kit" },
      statusOptions,
    );
    const [listed] = await listPlugins(fixture.workspace, statusOptions);
    assert.deepEqual([off.state, listed?.state, statusChecks], ["disabled", "disabled", 0]);
    const on = await setPluginEnabled(
      fixture.workspace,
      { enabled: true, pluginId: "status-kit" },
      statusOptions,
    );
    assert.equal(on.state, "needs_configuration");
    assert.equal(statusChecks, 1);
  });

  test("a readiness check that fails hides nothing: its actions stay, and running one is an outage", async () => {
    const message = "Couldn't check whether Status kit is ready. Try again in a moment.";
    const [listed] = await listPlugins(fixture.workspace, statusOptions);
    assert.deepEqual([listed?.state, listed?.stateMessage], ["needs_configuration", message]);
    const actions = await listPluginActions(fixture.workspace, {}, statusOptions);
    assert.deepEqual(
      actions.map((action) => action.id),
      ["ping"],
    );
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "ping", input: {}, pluginId: "status-kit", target: {} },
        statusOptions,
      ),
      hasCode("SERVICE_UNAVAILABLE", message),
    );
  });

  test("stores secrets encrypted per workspace and plugin, write-only", async () => {
    const info = await setPluginSecrets(
      fixture.workspace,
      { pluginId: "test-kit", secrets: { apiKey: `  ${SECRET}  ` } },
      options,
    );
    assert.equal(info.secrets[0]?.isSet, true);
    assert.equal(info.state, "enabled");
    assert.ok(!JSON.stringify(info).includes(SECRET), "the value never leaves the server");
    const row = await db.query.pluginInstallation.findFirst({
      where: { organizationId: fixture.organizationId, pluginId: "test-kit" },
    });
    const envelope = row?.secrets ?? "";
    assert.ok(envelope.startsWith("v1."));
    assert.ok(!envelope.includes(SECRET));
    assert.deepEqual(
      JSON.parse(openSecret(envelope, pluginSecretsAad(fixture.organizationId, "test-kit"))),
      { apiKey: SECRET },
    );
    assert.throws(() => openSecret(envelope, pluginSecretsAad("other-org", "test-kit")));
    await assert.rejects(
      setPluginSecrets(
        fixture.workspace,
        { pluginId: "test-kit", secrets: { nope: "x" } },
        options,
      ),
      hasCode("BAD_REQUEST"),
    );
  });

  test("runs an action with the plugin's context and the stored secret", async () => {
    const result = await runPluginAction(
      fixture.workspace,
      { actionId: "echo", input: { text: "hey" }, pluginId: "test-kit", target: {} },
      options,
    );
    assert.deepEqual(result, {
      data: {
        actor: "plugin",
        greeting: "hi",
        key: SECRET,
        text: "hey",
        workspace: fixture.organizationId,
      },
      kind: "result",
      message: "Echoed",
    });
  });

  test("validates input and target, and refuses unknown actions", async () => {
    const run = (input: Parameters<typeof runPluginAction>[1]) =>
      runPluginAction(fixture.workspace, input, options);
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
        actionId: "rename",
        input: { name: "x", recordId: "1" },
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
  });

  test("writes through the plugin with the caller's scopes", async () => {
    const recordId = await firstCompanyId();
    const input = {
      actionId: "rename",
      input: { name: "Renamed by plugin", recordId },
      pluginId: "test-kit",
      target: { object: "companies" },
    };
    await assert.rejects(
      runPluginAction(
        apiKeyWorkspace(fixture.organizationId, ["plugins:run", "records:read"]),
        input,
        options,
      ),
      /doesn't have Change records \(records:write\)/u,
    );
    const result = await runPluginAction(
      apiKeyWorkspace(fixture.organizationId, ["plugins:run", "records:write"]),
      input,
      options,
    );
    assert.deepEqual(result, { data: recordId, kind: "result", message: null });
    const [event] = await db.query.recordEvent.findMany({
      orderBy: { createdAt: "desc" },
      where: { kind: "updated", organizationId: fixture.organizationId, recordId },
    });
    assert.deepEqual(event?.actor, { id: "test-kit", name: "Test kit", type: "plugin" });
  });

  test("naming records needs records:read, whether or not they exist", async () => {
    const runner = apiKeyWorkspace(fixture.organizationId, ["plugins:run"]);
    for (const recordId of [await firstCompanyId(), crypto.randomUUID()]) {
      await assert.rejects(
        runPluginAction(
          runner,
          {
            actionId: "score",
            input: {},
            pluginId: "test-kit",
            target: { attributeId: aiAttributeId, object: "companies", recordIds: [recordId] },
          },
          options,
        ),
        (error: Error) =>
          hasCode("FORBIDDEN")(error) &&
          error.message ===
            "This key doesn't have Read records (records:read). An owner or admin can create a key with it.",
      );
    }
  });

  test("keeps a cell's provenance when a status-only write leaves it out", async () => {
    const recordId = await firstCompanyId();
    const result = await runPluginAction(
      fixture.workspace,
      {
        actionId: "score",
        input: {},
        pluginId: "test-kit",
        target: {
          attributeId: aiAttributeId,
          object: "companies",
          recordIds: [recordId, recordId],
        },
      },
      options,
    );
    assert.deepEqual(result, { data: 1, kind: "result", message: null });
    const { record } = await getRecord(fixture.workspace, { object: "companies", recordId });
    assert.equal(record.values[aiAttributeId], "scored");
    assert.equal(record.cells[aiAttributeId]?.status, "running");
    assert.deepEqual(record.cells[aiAttributeId]?.provenance, {
      actor: { id: "test-kit", name: "Test kit", type: "plugin" },
      evidence: "Because",
      model: "test-model",
    });
  });

  test("maps plugin failures to safe one-line errors", async () => {
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "explode", input: {}, pluginId: "test-kit", target: {} },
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
    const key = apiKeyWorkspace(fixture.organizationId, ["plugins:run"]);
    assert.deepEqual(await ids(undefined, key), ["echo"]);
    assert.deepEqual(await ids("companies"), ["rename", "score", "column-tool"]);
    assert.deepEqual(await ids("people"), ["rename"]);
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "test-kit" }, options);
    assert.deepEqual(await ids("companies"), []);
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "echo", input: { text: "x" }, pluginId: "test-kit", target: {} },
        options,
      ),
      /Test kit is turned off/u,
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
    // Typed actions only where an attribute of their type is: the AI score on companies.
    assert.deepEqual(expected.get("score"), ["companies"]);
    assert.deepEqual(expected.get("column-tool"), ["companies"]);
    assert.ok(expected.get("rename")?.includes("people"));
    // One object described is offered its own actions.
    const one = await describeWorkspace(fixture.workspace, { object: "companies" }, options);
    assert.deepEqual(
      offeredOn(one.actions),
      new Map([
        ["echo", []],
        ["explode", []],
        ["rename", ["companies"]],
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
        (error: Error) =>
          hasCode("BAD_REQUEST")(error) && error.message === "People doesn't accept new records.",
      );
      assert.deepEqual(insertedInto, [], "execute never ran");
    } finally {
      await db.update(crmObject).set({ canInsert: true }).where(eq(crmObject.id, people.object.id));
    }
    await addTo("people");
    assert.deepEqual(insertedInto, ["people"]);
  });

  test("refuses actions of a plugin that isn't ready", async () => {
    await setPluginSecrets(
      fixture.workspace,
      { pluginId: "test-kit", secrets: { apiKey: null } },
      options,
    );
    assert.deepEqual(await listPluginActions(fixture.workspace, {}, options), []);
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        { actionId: "echo", input: { text: "x" }, pluginId: "test-kit", target: {} },
        options,
      ),
      (error: Error) =>
        hasCode("PRECONDITION_FAILED")(error) &&
        error.message === "Add Test kit key to use Test kit.",
    );
    await setPluginSecrets(
      fixture.workspace,
      { pluginId: "test-kit", secrets: { apiKey: SECRET } },
      options,
    );
  });

  test("an action kept from agents is refused to them, whatever their scopes", async () => {
    const key = apiKeyWorkspace(fixture.organizationId, ["plugins:run"]);
    await assert.rejects(
      runPluginAction(
        key,
        { actionId: "explode", input: {}, pluginId: "test-kit", target: {} },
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

  test("delivers record events to enabled plugins, acting as the plugin", async () => {
    const kv = createPluginKv(fixture.organizationId, "test-kit");
    await kv.delete("last-created");
    const recordId = await firstCompanyId();
    const stored = await waitFor(() => kv.get("last-created"));
    assert.deepEqual(stored, { actor: "plugin", recordId });
  });

  test("a write's warning goes to the run log: delayed recording as info, values not kept as warn", async () => {
    assert.deepEqual(
      warningLogEntry({
        attributeIds: ["a1"],
        code: "VALUES_NOT_KEPT",
        message: "Saved, but some field values weren't kept.",
        recordIds: ["r1", "r2"],
      }),
      {
        level: "warn",
        message:
          "Saved, but some field values weren't kept. Records: r1, r2. Attributes not kept: a1.",
      },
    );
    const plugin = registry.plugins.get("test-kit");
    assert.ok(plugin);
    const logged: [RunLogLevel, string][] = [];
    const ctx = createPluginContext({
      initiator: fixture.workspace,
      installation: await loadInstallation(fixture.organizationId, plugin.manifest.id),
      origin: "test",
      plugin,
      run: {
        id: "run-log",
        log: async (level, message) => {
          logged.push([level, message]);
          await Promise.resolve();
        },
      },
      signal: AbortSignal.timeout(30_000),
      startJob: () => Promise.reject(new Error("No jobs here.")),
    });
    const recordId = await firstCompanyId();
    try {
      // Our database refuses the workspace's events: the write is saved, its activity delayed.
      await withAppTrigger("record_event", fixture.organizationId, REFUSE_FOR_GOOD, () =>
        ctx.records.update({
          object: "companies",
          recordId,
          values: { [nameId() ?? ""]: "Delayed Co" },
        }),
      );
    } finally {
      await db
        .delete(recordWriteIntent)
        .where(eq(recordWriteIntent.organizationId, fixture.organizationId));
    }
    assert.deepEqual(logged, [
      [
        "info",
        `Saved to Workspace database. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest. Records: ${recordId}.`,
      ],
    ]);
  });

  test("a plugin context holds its code to the procedures' access, with its starter's scopes", async () => {
    const plugin = registry.plugins.get("test-kit");
    assert.ok(plugin);
    const started: string[] = [];
    const contextFor = async (scopes: Scope[]) =>
      createPluginContext({
        initiator: apiKeyWorkspace(fixture.organizationId, scopes),
        installation: await loadInstallation(fixture.organizationId, plugin.manifest.id),
        origin: "test",
        plugin,
        run: null,
        signal: AbortSignal.timeout(30_000),
        startJob: (request) => {
          started.push(request.jobId);
          return Promise.reject(new Error("Started."));
        },
      });
    const reader = await contextFor(["records:read"]);
    const page = await reader.records.list({ limit: 1, object: "companies" });
    assert.ok(page.rows.length > 0);
    const start = { input: {}, jobId: "job", title: "Job" };
    await assert.rejects(reader.runs.start(start), pluginLacks("plugins:run"));
    await assert.rejects(reader.objects.list(), pluginLacks("schema:read"));
    await assert.rejects(
      reader.records.setCells({ cells: [], object: "companies" }),
      pluginLacks("records:write"),
    );
    assert.deepEqual(started, [], "a refused start never reaches the engine");
    const runner = await contextFor(["plugins:run"]);
    await assert.rejects(runner.runs.start(start), { message: "Started." });
    await assert.rejects(runner.records.list({ object: "companies" }), pluginLacks("records:read"));
    assert.deepEqual(started, ["job"]);
  });

  test("kv stores JSON per plugin and workspace", async () => {
    const kv = createPluginKv(fixture.organizationId, "test-kit");
    await kv.set("counter", { n: 1 });
    await kv.set("counter", { n: 2 });
    assert.deepEqual(await kv.get("counter"), { n: 2 });
    assert.equal(await createPluginKv(fixture.organizationId, "other").get("counter"), null);
    await kv.delete("counter");
    assert.equal(await kv.get("counter"), null);
    await assert.rejects(kv.set("", 1), /keys must be/u);
  });

  test("a context loads an object once, and again after it adds a field itself", async () => {
    const plugin = registry.plugins.get("test-kit");
    assert.ok(plugin);
    const ctx = createPluginContext({
      initiator: fixture.workspace,
      installation: await loadInstallation(fixture.organizationId, plugin.manifest.id),
      origin: "test",
      plugin,
      run: null,
      signal: AbortSignal.timeout(30_000),
      startJob: () => Promise.reject(new Error("No jobs here.")),
    });
    const labels = async () => {
      const schema = await ctx.objects.get("people");
      return schema?.attributes.map((attribute) => attribute.label) ?? [];
    };
    const loaded = await labels();
    assert.ok(loaded.length > 0);
    // A field added elsewhere meanwhile: the context keeps the rows it loaded.
    const elsewhere = { config: {}, label: "Added elsewhere", object: "people", type: "text" };
    await createAttribute(fixture.workspace, elsewhere);
    assert.deepEqual(await labels(), loaded);
    // A field the plugin adds through the context: it loads the object again.
    await ctx.objects.createAttribute({ ...elsewhere, label: "Added by the plugin" });
    const reloaded = await labels();
    assert.ok(reloaded.includes("Added elsewhere"));
    assert.ok(reloaded.includes("Added by the plugin"));
  });
});
