import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { eq } from "@repo/db";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { getObject } from "../crm/objects";
import { authenticateOAuthToken } from "../oauth/oauth-auth";
import { dbSuiteSkip } from "../testing/db-suite";
import { connectApp, resetOAuthRateLimits } from "../testing/oauth";
import { signUp } from "../testing/people";
import { createRecord } from "../testing/records";
import { routerClientFor } from "../testing/router-client";
import { waitFor } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  apiKeyWorkspace,
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { dispatchWorkspaceEvent } from "./event-dispatch";
import { onWorkspaceEvent } from "./events";
import { createPluginKv } from "./plugin-kv";
import { createPluginRegistry } from "./registry";

/**
 * Event handlers act with every scope of the workspace: enabling a plugin authorizes its
 * automations, so a record created by a records-only API key or a connected app still gets its
 * handlers' work done (reading schema), as the plugin.
 */
const manifest = definePluginManifest({
  category: "data",
  description: "Listens to record events.",
  icon: "activity",
  id: "event-probe",
  name: "Event probe",
  tier: "default",
});

const probe = definePluginServer(manifest, (api) => {
  api.events.on("record.created", async ({ ctx, event }) => {
    const object = await ctx.objects.get(event.object.id);
    await ctx.kv.set(`seen:${event.recordId}`, {
      actor: ctx.actor.type,
      attributes: object?.attributes.length ?? -1,
    });
  });
});

const registry = createPluginRegistry([manifest], { "event-probe": probe });
const seenSchema = z.object({ actor: z.string(), attributes: z.number() });

describe("plugin event dispatch", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;
  let stop: (() => void) | null = null;

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    stop = onWorkspaceEvent((event) => dispatchWorkspaceEvent(event, { registry }));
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
  });

  test("handlers of a connected app's write act with every scope", async () => {
    await resetOAuthRateLimits();
    const owner = await signUp("Oona");
    try {
      const tokens = await connectApp(owner, {
        organizationId: owner.organizationId,
        scope: "records:read records:write",
      });
      const authed = await authenticateOAuthToken(tokens.access_token);
      assert.ok(authed.ok);
      const app = routerClientFor({ grant: authed.grant, kind: "oauth" });
      const {
        records: [record],
      } = await app.records.create({
        object: "companies",
        records: [{ values: { name: "Connected Co" } }],
      });
      assert.ok(record);
      const kv = createPluginKv(owner.organizationId, "event-probe");
      const seen = seenSchema.parse(await waitFor(() => kv.get(`seen:${record.id}`)));
      assert.equal(seen.actor, "plugin");
      assert.ok(seen.attributes > 0, "the handler read the schema the app can't");
    } finally {
      await db.delete(organization).where(eq(organization.id, owner.organizationId));
      await db.delete(user).where(eq(user.id, owner.id));
    }
  });
});
