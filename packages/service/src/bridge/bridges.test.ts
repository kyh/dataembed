import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { closeFrame, MAX_BODY_BYTES } from "@repo/contract/bridge/bridge-frames";
import { BRIDGE_PROTOCOL, BRIDGE_PROTOCOL_HEADER } from "@repo/contract/bridge/bridge-protocol";
import { bridgeClaimSchema } from "@repo/contract/bridge/bridge-schema";
import type { TableCopy } from "@repo/contract/data-source/table-copy-schema";
import { and, eq, like, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridge, bridgeFrame, dataSource } from "@repo/db/drizzle-schema";
import { member, rateLimit } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { getAutomation, createAutomation } from "../automation/automations";
import { queueRecordChanges } from "../automation/automation-runs";
import { getTableCopy } from "../data-source/table-copies";
import { fakeEveRuntime } from "../testing/agent-sessions";
import { getObject } from "../object/objects";
import { customerDatabaseUrl, customerEndpoint } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { targetOf } from "../testing/pg-proxy";
import { routerClientFor, sessionClientFor } from "../testing/router-client";
import { until } from "../testing/timing";
import type { TlsServer } from "../testing/tls-server";
import { startTlsServer, TEST_CA } from "../testing/tls-server";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  addMember,
  closeTestPools,
  createTestWorkspace,
  testKeyPrincipal,
} from "../testing/workspace.fixture";
import { serveClaim, servePoll, serveStatus } from "./bridge-endpoints";
import { bridgeRequest, postFrames, startPump } from "./bridge-pump.test-utils";
import { pruneFrames, sendFrames, takeFrames } from "./relay";
import { closeRelayListener } from "./relay-listener";

const APP = "http://bridge.test";

let claims = 0;

const claim = (code: string, protocol: number | null = BRIDGE_PROTOCOL) => {
  claims += 1;

  return serveClaim(
    new Request(`${APP}/api/bridge/pair`, {
      body: JSON.stringify({ code }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `203.0.113.${claims}`,
        ...(protocol === null ? { "x-old": "1" } : { [BRIDGE_PROTOCOL_HEADER]: String(protocol) }),
      },
      method: "POST",
    }),
  );
};

const claimToken = async (code: string) => {
  const response = await claim(code);
  assert.equal(response.status, 200, await response.clone().text());
  const { token } = bridgeClaimSchema.parse(await response.json());

  return token;
};

const statusCode = async (response: Promise<Response>) => {
  const { status } = await response;

  return status;
};

const statusOf = (token: string) => serveStatus(bridgeRequest(token, "status"));

const TUNNEL = "1f0e2d3c-4b5a-4968-8776-655443322110";

const DEALS = (S: string) => `
  CREATE TABLE ${S}.deals (id serial PRIMARY KEY, title text NOT NULL, amount int);
  INSERT INTO ${S}.deals (title, amount) SELECT 'Deal ' || n, n * 100 FROM generate_series(1, 60) AS n;
`;

describe("bridges", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let tls: TlsServer;
  let customer: postgres.Sql;
  const schema = `crm_bridge_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  const { password, ...login } = customerEndpoint();
  const passwordFor = () => password;

  const owner = () => sessionClientFor(fixture.userId);

  const pairBridge = async (name: string, target: { host: string; port: number }) => {
    const made = await owner().bridges.create({ ...target, name, workspace: fixture.slug });

    return { bridge: made.bridge, token: await claimToken(made.pairing.code) };
  };

  const bridgedConnection = {
    ...login,
    ca: null,
    host: "localhost",
    password: "",
    port: 5432,
    sslMode: "disable" as const,
  };

  before(async () => {
    await db.delete(rateLimit).where(like(rateLimit.key, "%|bridge.claim"));
    fixture = await createTestWorkspace();
    tls = await startTlsServer(targetOf(customerDatabaseUrl()));
    customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
    await customer.unsafe(`CREATE SCHEMA ${S}`);
    await customer.unsafe(DEALS(S));
  });

  after(async () => {
    await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await customer.end({ timeout: 1 });
    await tls.close();
    await fixture.remove();
    await closeTestPools();
    await closeRelayListener();
  });

  test("a pairing code works once, for its member, and the credential reads where it stands", async () => {
    const made = await owner().bridges.create({
      host: "localhost",
      name: "Kim's laptop",
      port: 10_001,
      workspace: fixture.slug,
    });

    assert.equal(made.bridge.status.state, "pairing");
    assert.match(made.pairing.code, /^[\dA-HJKMNP-TV-Z]{8}$/u);

    const token = await claimToken(made.pairing.code.toLowerCase());
    assert.equal(await statusCode(claim(made.pairing.code)), 400);
    assert.equal(await statusCode(claim("NOT-ACODE")), 400);

    const standing = await statusOf(token);
    assert.equal(standing.status, 200);
    assert.deepEqual(await standing.json(), {
      bridge: {
        id: made.bridge.id,
        name: "Kim's laptop",
        target: { host: "localhost", port: 10_001 },
      },
      dataSources: [],
      workspace: { name: `${"Test User"}'s workspace`, slug: fixture.slug },
    });
    assert.equal(await statusCode(statusOf("deb_not-a-token")), 401);

    const { bridges } = await owner().bridges.list({ workspace: fixture.slug });
    const listed = bridges.find(({ id }) => id === made.bridge.id);
    assert.deepEqual(listed?.status, { lastSeenAt: null, state: "offline" });
    assert.equal(listed?.owner?.name, "Test User");
    const stored = await db.query.bridge.findFirst({ where: { id: made.bridge.id } });
    assert.ok(stored?.tokenHash && !stored.tokenHash.includes(token));
  });

  test("only owners and admins make or revoke one; an agent's ask waits for an approval", async () => {
    const memberUser = await addMember(fixture.organizationId, "member", "Mo");

    await assert.rejects(
      sessionClientFor(memberUser).bridges.create({
        host: "localhost",
        name: "Mo's laptop",
        port: 5432,
        workspace: fixture.slug,
      }),
      { code: "FORBIDDEN" },
    );

    await assert.rejects(
      routerClientFor(testKeyPrincipal(fixture, "write")).bridges.list({ workspace: fixture.slug }),
      { code: "FORBIDDEN" },
    );

    await assert.rejects(
      routerClientFor(testKeyPrincipal(fixture, "admin")).bridges.create({
        host: "localhost",
        name: "Agent's bridge",
        port: 5432,
        workspace: fixture.slug,
      }),
      { code: "PENDING_APPROVAL" },
    );
  });

  test("a local source reads a grid page in one round trip, writes with activity and Undo, and holds no password", async () => {
    const { bridge: made, token } = await pairBridge("Grid laptop", {
      host: "localhost",
      port: 5432,
    });

    const pump = startPump(token, targetOf(customerDatabaseUrl()), passwordFor);

    try {
      const { dataSource: created } = await owner().dataSources.create({
        bridge: made.id,
        connection: { ...bridgedConnection, password: "typed but never kept" },
        name: "Local deals",
        schemas: [schema],
        workspace: fixture.slug,
      });

      assert.equal(created.bridge?.status.state, "online");
      assert.equal(created.health.state, "ok", JSON.stringify(created.health));

      const stored = await db.query.dataSource.findFirst({ where: { id: created.id } });
      assert.equal(stored?.secrets, null);
      assert.ok(stored && !("password" in stored.connection));

      const { objects } = await owner().objects.list({ workspace: fixture.slug });

      const deals = objects.find(
        (object) => object.dataSourceId === created.id && object.sourceTable === "deals",
      );

      assert.ok(deals);

      await owner().records.list({ limit: 50, object: deals.slug, workspace: fixture.slug });
      const mark = { lines: pump.lines.length, posts: pump.counts.posts };
      const started = performance.now();

      const page = await owner().records.list({
        limit: 50,
        object: deals.slug,
        workspace: fixture.slug,
      });

      const ms = performance.now() - started;
      const reads = pump.lines.slice(mark.lines).filter((line) => line.startsWith("opened"));

      assert.equal(page.rows.length, 50);
      assert.equal(reads.length, 2, "the page and its count, side by side");
      assert.equal(pump.counts.posts - mark.posts, 2, "each in one round trip");
      console.log(`[bridge] a 50-row page and its count through the bridge: ${ms.toFixed(0)} ms`);

      const [first] = page.rows;
      assert.ok(first);
      const { attributes } = await getObject(fixture.workspace, deals.slug);
      const titleAttribute = attributes.find((attribute) => attribute.slug === "title");
      assert.ok(titleAttribute);

      const updated = await owner().records.update({
        object: deals.slug,
        recordId: first.id,
        values: { [titleAttribute.id]: "Renamed through the bridge" },
        workspace: fixture.slug,
      });

      const [changed] = await customer.unsafe(`SELECT title FROM ${S}.deals WHERE id = $1`, [
        first.id,
      ]);

      assert.equal(changed?.title, "Renamed through the bridge");
      assert.ok(updated.activityIds.length > 0);

      await owner().activity.undo({ activityIds: updated.activityIds, workspace: fixture.slug });

      const [restored] = await customer.unsafe(`SELECT title FROM ${S}.deals WHERE id = $1`, [
        first.id,
      ]);

      assert.equal(restored?.title, `Deal ${first.id}`);

      await db
        .update(dataSource)
        .set({ accessMode: "read_only" })
        .where(eq(dataSource.id, created.id));
      await assert.rejects(
        owner().records.update({
          object: deals.slug,
          recordId: first.id,
          values: { [titleAttribute.id]: "Never written" },
          workspace: fixture.slug,
        }),
        /read-only/iu,
      );

      await assert.rejects(
        customer.unsafe(`SELECT 1 FROM ${S}.deals WHERE title = 'Never written'`).then((rows) => {
          if (rows.length > 0) {
            throw new Error("written");
          }

          throw new Error("not written");
        }),
        /not written/u,
      );

      await db
        .update(dataSource)
        .set({ accessMode: "read_write" })
        .where(eq(dataSource.id, created.id));

      await pump.stop();

      const offline = await owner().dataSources.get({
        dataSource: created.id,
        workspace: fixture.slug,
      });

      assert.equal(offline.dataSource.health.state, "bridge_offline");

      const refusedAt = performance.now();

      await assert.rejects(
        owner().records.list({ object: deals.slug, workspace: fixture.slug }),
        (error: Error) => {
          assert.match(error.message, /^Local deals is on Grid laptop, which is offline\./u);
          assert.equal("code" in error && error.code, "PRECONDITION_FAILED");

          return true;
        },
      );

      assert.ok(performance.now() - refusedAt < 2000, "refused at once, never a timeout");

      const { platform, runtime } = fakeEveRuntime();
      platform.respond(() => []);

      const { automation: watching } = await createAutomation(fixture.workspace, {
        connections: [],
        name: "Watch local deals",
        prompt: "Look at each deal.",
        trigger: {
          fields: [titleAttribute.id],
          kind: "records",
          object: deals.slug,
          on: ["updated"],
        },
      });

      await queueRecordChanges(runtime, fixture.organizationId, deals.id, [
        {
          body: {
            changes: [{ after: "B", attributeId: titleAttribute.id, before: "A" }],
            kind: "record_updated",
          },
          recordId: first.id,
        },
      ]);

      const runs = await db.query.agentSession.findMany({ where: { automationId: watching.id } });
      const { automation: waiting } = await getAutomation(fixture.workspace, watching.id);
      assert.equal(runs.length, 0, "no run starts while its computer is away");
      assert.equal(waiting.queued, 1, "its change stays queued for when it's back");
    } finally {
      await pump.stop().catch(() => null);
    }
  });

  test("the console and TLS run on the bridge's computer, and a missing password there says so", async () => {
    const { bridge: made, token } = await pairBridge("Relay laptop", {
      host: "localhost",
      port: tls.port,
    });

    const connection = {
      ...bridgedConnection,
      ca: TEST_CA,
      port: tls.port,
      sslMode: "verify-full" as const,
    };

    const keyless = startPump(token, { host: "127.0.0.1", port: tls.port }, () => null);

    try {
      const tested = await owner().dataSources.testConnection({
        bridge: made.id,
        connection,
        workspace: fixture.slug,
      });

      assert.equal(tested.ok ? null : tested.kind, "auth");
      assert.match(tested.ok ? "" : tested.message, /pnpm bridge password/u);
    } finally {
      await keyless.stop();
    }

    const pump = startPump(token, { host: "127.0.0.1", port: tls.port }, passwordFor);

    try {
      await assert.rejects(
        owner().dataSources.create({
          bridge: made.name,
          connection: { ...connection, port: tls.port + 1 },
          name: "Wrong port",
          schemas: ["public"],
          workspace: fixture.slug,
        }),
        /connects to localhost:\d+ only/u,
      );

      const { dataSource: created } = await owner().dataSources.create({
        bridge: made.id,
        connection,
        name: "Bridged",
        schemas: [schema],
        workspace: fixture.slug,
      });

      const answer = await owner().sql.query({
        dataSource: created.id,
        sql: "select current_setting('ssl_library', true) as library, 41 + 1 as answer",
        workspace: fixture.slug,
      });

      assert.deepEqual(
        answer.columns.map((column) => column.type),
        ["text", "integer"],
      );
      assert.deepEqual(answer.rows.at(0)?.at(1), "42");

      await assert.rejects(
        owner().sql.query({ dataSource: created.id, sql: "select $1", workspace: fixture.slug }),
        /Parameters/u,
      );

      await assert.rejects(
        owner().sql.query({
          dataSource: created.id,
          sql: "select 1; select 2",
          workspace: fixture.slug,
        }),
        /one statement at a time/u,
      );
    } finally {
      await pump.stop();
    }
  });

  test("an old bridge is refused with the update message, never a hang, and its sources say why", async () => {
    const { bridge: made, token } = await pairBridge("Old laptop", {
      host: "localhost",
      port: 5432,
    });

    const pump = startPump(token, targetOf(customerDatabaseUrl()), passwordFor);

    try {
      await owner().dataSources.create({
        bridge: made.id,
        connection: bridgedConnection,
        name: "Through an old bridge",
        schemas: [schema],
        workspace: fixture.slug,
      });
    } finally {
      await pump.stop();
    }

    const old = await servePoll(bridgeRequest(token, "poll", { method: "POST" }, null));
    assert.equal(old.status, 426);
    assert.match(await old.text(), /update it/u);
    assert.equal(await statusCode(claim("ABCD-EFGH", null)), 426);

    const { bridges } = await owner().bridges.list({ workspace: fixture.slug });
    assert.equal(bridges.find(({ id }) => id === made.id)?.status.state, "outdated");

    await assert.rejects(
      owner().sql.query({
        dataSource: "Through an old bridge",
        sql: "select 1",
        workspace: fixture.slug,
      }),
      /is on Old laptop, whose bridge is out of date: update it there/u,
    );
  });

  test("a copy to or from a local source runs on its computer, a cloud side's login sent only to it", async () => {
    const cloudSchema = `crm_cloud_${randomBytes(4).toString("hex")}`;
    const copiedSchema = `crm_back_${randomBytes(4).toString("hex")}`;
    await customer.unsafe(`CREATE SCHEMA "${cloudSchema}"; CREATE SCHEMA "${copiedSchema}"`);

    const { bridge: made, token } = await pairBridge("Copy laptop", {
      host: "localhost",
      port: 5432,
    });

    const pump = startPump(token, targetOf(customerDatabaseUrl()), passwordFor);

    try {
      const local = await owner().dataSources.create({
        bridge: made.id,
        connection: bridgedConnection,
        name: "Local for copies",
        schemas: [schema, copiedSchema],
        workspace: fixture.slug,
      });

      const cloud = await owner().dataSources.create({
        bridge: null,
        connection: { ...login, ca: null, password, sslMode: "disable" },
        name: "Cloud for copies",
        schemas: [cloudSchema],
        workspace: fixture.slug,
      });

      await db
        .update(dataSource)
        .set({ accessMode: "schema_write" })
        .where(and(eq(dataSource.organizationId, fixture.organizationId)));

      const toCloud = await owner().dataSources.copyTables({
        dataSource: local.dataSource.id,
        mode: "into_empty",
        select: { kind: "schema", schema },
        target: cloud.dataSource.id,
        targetSchema: cloudSchema,
        workspace: fixture.slug,
      });

      const up = await settled(fixture, toCloud.copy);
      assert.equal(up.state, "succeeded", up.error ?? "");
      assert.deepEqual(
        up.tables.map((table) => table.rows),
        [60],
      );

      const [{ n: copied } = { n: 0 }] = await customer.unsafe(
        `SELECT count(*)::int AS n FROM "${cloudSchema}".deals`,
      );

      assert.equal(copied, 60);
      assert.ok(pump.lines.some((line) => line.includes("started copy")));

      const back = await owner().dataSources.copyTables({
        dataSource: cloud.dataSource.id,
        mode: "into_empty",
        select: { kind: "schema", schema: cloudSchema },
        target: local.dataSource.id,
        targetSchema: copiedSchema,
        workspace: fixture.slug,
      });

      const down = await settled(fixture, back.copy);
      assert.equal(down.state, "succeeded", down.error ?? "");

      const [{ n: returned } = { n: 0 }] = await customer.unsafe(
        `SELECT count(*)::int AS n FROM "${copiedSchema}".deals`,
      );

      assert.equal(returned, 60);

      const logged = await owner().activity.list({ workspace: fixture.slug });
      assert.ok(
        JSON.stringify(logged).includes("Copied 1 table from Cloud for copies to Local for copies"),
      );
    } finally {
      await pump.stop();
      await customer.unsafe(
        `DROP SCHEMA IF EXISTS "${cloudSchema}" CASCADE; DROP SCHEMA IF EXISTS "${copiedSchema}" CASCADE`,
      );
    }
  });

  test("revoking stops its credential; a bridge in use stays, so its source still names it", async () => {
    const { bridge: made, token } = await pairBridge("Revoked laptop", {
      host: "localhost",
      port: 5432,
    });

    const pump = startPump(token, targetOf(customerDatabaseUrl()), passwordFor);

    try {
      await owner().dataSources.create({
        bridge: made.id,
        connection: bridgedConnection,
        name: "Through revoked",
        schemas: [schema],
        workspace: fixture.slug,
      });
    } finally {
      await pump.stop();
    }

    const revoked = await owner().bridges.revoke({ bridge: made.name, workspace: fixture.slug });
    assert.equal(revoked.bridge?.status.state, "revoked");
    assert.equal(await statusCode(statusOf(token)), 401);

    const { dataSource: listed } = await owner().dataSources.get({
      dataSource: "Through revoked",
      workspace: fixture.slug,
    });

    assert.match(
      listed.health.state === "bridge_offline" ? listed.health.message : "",
      /whose bridge was revoked: pair it again/u,
    );

    const again = await owner().bridges.pair({ bridge: made.id, workspace: fixture.slug });
    assert.equal(again.bridge.status.state, "pairing");
    await claimToken(again.pairing.code);

    const unused = await owner().bridges.create({
      host: "localhost",
      name: "Unused",
      port: 5432,
      workspace: fixture.slug,
    });

    assert.deepEqual(
      await owner().bridges.revoke({ bridge: unused.bridge.id, workspace: fixture.slug }),
      { bridge: null },
    );
  });

  test("a bridge stops working once the member who paired it leaves", async () => {
    const adminUser = await addMember(fixture.organizationId, "admin", "Ada");

    const made = await sessionClientFor(adminUser).bridges.create({
      host: "localhost",
      name: "Ada's laptop",
      port: 5432,
      workspace: fixture.slug,
    });

    const token = await claimToken(made.pairing.code);
    assert.equal(await statusCode(statusOf(token)), 200);

    await db
      .delete(member)
      .where(and(eq(member.organizationId, fixture.organizationId), eq(member.userId, adminUser)));

    assert.equal(await statusCode(statusOf(token)), 401);

    const { bridges } = await owner().bridges.list({ workspace: fixture.slug });
    assert.deepEqual(bridges.find(({ id }) => id === made.bridge.id)?.status, {
      state: "owner_left",
    });
  });

  test("frames are read once, a post over its cap or garbled is refused, and old ones are pruned", async () => {
    const { bridge: made, token } = await pairBridge("Frames laptop", {
      host: "localhost",
      port: 5432,
    });

    const relay = { id: made.id, organizationId: fixture.organizationId };

    assert.equal(await statusCode(postFrames(token, [closeFrame(TUNNEL, 0)])), 204);
    assert.equal(await statusCode(postFrames(token, [closeFrame(TUNNEL, 0)])), 204);
    const taken = await takeFrames(relay, "to_server", TUNNEL);
    assert.equal(taken.length, 1);
    assert.deepEqual(await takeFrames(relay, "to_server", TUNNEL), []);

    const tooBig = await serveFramesOf(token, new Uint8Array(MAX_BODY_BYTES + 1));
    assert.equal(tooBig.status, 413);
    assert.equal(await statusCode(serveFramesOf(token, new Uint8Array([1, 2, 3]))), 400);

    await sendFrames(relay, "to_bridge", [closeFrame(TUNNEL, 5)]);
    await db
      .update(bridgeFrame)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(eq(bridgeFrame.bridgeId, made.id));
    assert.equal(await pruneFrames(relay), 1);

    const poll = await servePoll(
      bridgeRequest(token, "poll", { method: "POST", signal: AbortSignal.timeout(200) }),
    );

    assert.equal(poll.status, 200);
    const seen = await db.query.bridge.findFirst({ where: { id: made.id } });
    assert.ok(seen?.lastSeenAt && seen.onlineUntil && seen.onlineUntil > new Date());
    await poll.body?.cancel();
    await db.update(bridge).set({ onlineUntil: null }).where(eq(bridge.id, made.id));
  });
});

const settled = async (fixture: TestWorkspace, copy: TableCopy) => {
  let latest = copy;

  await until(
    async () => {
      const read = await getTableCopy(fixture.workspace, copy.id);
      latest = read.copy;

      return latest.state !== "running";
    },
    "the copy settles",
    30_000,
    50,
  );

  return latest;
};

const serveFramesOf = async (token: string, body: Uint8Array) => {
  const { serveFrames } = await import("./bridge-endpoints");

  return await serveFrames(bridgeRequest(token, "frames", { body, method: "POST" }));
};
