import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { ensureWorkspace } from "../crm/bootstrap";
import { getObject } from "../crm/objects";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { startPluginEventDispatch } from "./event-dispatch";
import { createPluginKv } from "./plugin-kv";
import { createPluginRegistry } from "./registry";
import { apiKeyWorkspace, waitFor } from "./testing";
import { createRecord } from "../testing/records";

/**
 * Event handlers act with every scope of the workspace: enabling a plugin authorizes its
 * automations, so a record created by a records-only API key still gets its handlers' work done
 * (reading schema, starting runs), while the causer stays the run's `startedBy`.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const manifest = definePluginManifest({
  category: "productivity",
  defaultEnabled: true,
  description: "Listens to record events.",
  icon: "radar",
  id: "event-probe",
  name: "Event probe",
  secrets: {},
  settings: {},
});

const probe = definePluginServer(manifest, (api) => {
  api.jobs.register({
    id: "noop",
    input: z.object({}),
    state: z.null(),
    step: () => Promise.resolve({ done: true, state: null }),
  });
  api.events.on("record.created", async ({ ctx, event }) => {
    const object = await ctx.objects.get(event.object.id);
    const run = await ctx.runs.start({
      input: {},
      jobId: "noop",
      objectId: event.object.id,
      title: "Probe a new record",
    });
    await ctx.kv.set(`seen:${event.recordId}`, {
      actor: ctx.actor.type,
      attributes: object?.attributes.length ?? -1,
      runId: run.id,
    });
  });
});

const registry = createPluginRegistry([probe]);
const seenSchema = z.object({ actor: z.string(), attributes: z.number(), runId: z.uuid() });

describe("plugin event dispatch", { skip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;
  let stop: (() => void) | null = null;

  before(async () => {
    fixture = await createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    stop = startPluginEventDispatch({ handOff: () => Promise.resolve(), registry });
  });

  after(async () => {
    stop?.();
    await fixture.remove();
    await closeTestPools();
  });

  test("handlers of a records-only key's write act with every scope", async () => {
    const key = apiKeyWorkspace(fixture.organizationId, ["records:read", "records:write"]);
    const name = companies.attributes.find((attribute) => attribute.slug === "name");
    assert.ok(name);
    const { record } = await createRecord(key, {
      object: "companies",
      values: { [name.id]: "Scoped Co" },
    });
    const kv = createPluginKv(fixture.organizationId, "event-probe");
    const seen = seenSchema.parse(await waitFor(() => kv.get(`seen:${record.id}`)));
    assert.equal(seen.actor, "plugin");
    assert.equal(seen.attributes, companies.attributes.length);
    const run = await db.query.run.findFirst({ where: { id: seen.runId } });
    assert.ok(run);
    assert.equal(run.scopes, null);
    assert.equal(run.actionId, "event:record.created");
    assert.deepEqual(run.startedBy, key.actor);
  });
});
