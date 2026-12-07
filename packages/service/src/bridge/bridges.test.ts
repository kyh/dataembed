import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { closeFrame, MAX_BODY_BYTES } from "@repo/contract/bridge/bridge-frames";
import { BRIDGE_PROTOCOL, BRIDGE_PROTOCOL_HEADER } from "@repo/contract/bridge/bridge-protocol";
import {
  bridgeClaimSchema,
  bridgeStandingSchema,
  pairingCodeOfKey,
  uniqueComputerName,
} from "@repo/contract/bridge/bridge-schema";
import { passwordAskOf, refusalReasonOf } from "@repo/contract/error-data";
import type { TableCopy } from "@repo/contract/table-copy/table-copy-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridgeFrames, bridges, dataSources } from "@repo/db/drizzle-schema";
import { members } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { queueRecordChanges } from "../automation/automation-runs.ts";
import { createAutomation, getAutomation } from "../automation/automations.ts";
import { getObject } from "../object/objects.ts";
import { getTableCopy, reportBridgedCopy } from "../table-copy/table-copies.ts";
import { fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { asKey } from "../testing/people.ts";
import { targetOf } from "../testing/pg-proxy.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { sourceDatabaseUrl, sourceEndpoint } from "../testing/source-database.ts";
import { newClientIp } from "../testing/test-client.ts";
import { until } from "../testing/timing.ts";
import type { TlsServer } from "../testing/tls-server.ts";
import { startTlsServer, TEST_CA } from "../testing/tls-server.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
  testKeyPrincipal,
} from "../testing/workspace.fixture.ts";
import { authenticateBridge, retireBridge } from "./bridge-credential.ts";
import { serveClaim, servePoll, serveStatus, serveUnpair } from "./bridge-endpoints.ts";
import { bridgeRequest, memoryVault, postFrames, startPump } from "./bridge-pump.test-utils.ts";
import { closeRelayListener } from "./relay-listener.ts";
import { pruneFrames, sendFrames, takeFrames } from "./relay.ts";

const APP = "http://bridge.test";

const claim = async (code: string, protocol: number | null = BRIDGE_PROTOCOL) =>
  await serveClaim(
    new Request(`${APP}/api/bridge/pair`, {
      body: JSON.stringify({ code }),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": newClientIp(),
        ...(protocol === null ? { "x-old": "1" } : { [BRIDGE_PROTOCOL_HEADER]: String(protocol) }),
      },
      method: "POST",
    }),
  );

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

const statusOf = async (token: string) => await serveStatus(bridgeRequest(token, "status"));

const unpair = async (token: string) =>
  await serveUnpair(bridgeRequest(token, "unpair", { method: "POST" }));

const CONFIRMED_ALREADY = {
  code: "CONFLICT",
  data: undefined,
  message: /pairing is confirmed already/u,
};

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
  const { password, ...login } = sourceEndpoint();

  const customerLogin = {
    database: login.database,
    host: login.host,
    port: login.port,
    user: login.username,
  };

  const knowing = () => memoryVault([[customerLogin, password]]);

  const owner = () => sessionClientFor(fixture.userId);

  let adminUserId: string;
  const admin = () => sessionClientFor(adminUserId);

  const pairBridge = async (name: string, as = owner()) => {
    const made = await as.bridges.create({ name, workspace: fixture.slug });

    return { bridge: made.bridge, token: await claimToken(made.pairing.code) };
  };

  const bridgedConnection = { ...login, ca: null, password: "", sslMode: "disable" as const };

  before(async () => {
    fixture = await createTestWorkspace();
    adminUserId = await addMember(fixture.workspaceId, "admin", "Una");
    tls = await startTlsServer(targetOf(sourceDatabaseUrl()));
    customer = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => {} });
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
    const made = await owner().bridges.create({ name: "Kim's laptop", workspace: fixture.slug });

    assert.equal(made.bridge.status.state, "pairing");
    assert.match(made.pairing.code, /^[\dA-HJKMNP-TV-Z]{8}$/u);

    const token = await claimToken(made.pairing.code.toLowerCase());
    assert.equal(await statusCode(claim(made.pairing.code)), 400);
    assert.equal(await statusCode(claim("NOT-ACODE")), 400);

    const standing = await statusOf(token);
    assert.equal(standing.status, 200);
    assert.deepEqual(await standing.json(), {
      bridge: { id: made.bridge.id, name: "Kim's laptop" },
      dataSources: [],
      workspace: { name: `Test User's workspace`, slug: fixture.slug },
    });
    assert.equal(await statusCode(statusOf("deb_not-a-token")), 401);

    const { bridges: listed } = await owner().bridges.list({ workspace: fixture.slug });
    const found = listed.find(({ id }) => id === made.bridge.id);
    assert.deepEqual(found?.status, { lastSeenAt: null, state: "offline" });
    assert.equal(found?.owner?.name, "Test User");
    const stored = await db.query.bridges.findFirst({ where: { id: made.bridge.id } });
    assert.ok(
      stored !== undefined &&
        stored.tokenHash !== undefined &&
        stored.tokenHash !== null &&
        stored.tokenHash !== "" &&
        !stored.tokenHash.includes(token),
    );
  });

  test("a computer pairs with the secret it keeps, once an admin confirms the code its key shows", async () => {
    const secret = randomBytes(32).toString("base64url");
    const key = createHash("sha256").update(secret).digest("hex");

    assert.equal(await statusCode(claim(secret)), 400, "nothing to claim before it is confirmed");

    const made = await owner().bridges.create({
      key,
      name: "Kim's desktop",
      workspace: fixture.slug,
    });

    assert.equal(made.pairing.code, pairingCodeOfKey(key));
    assert.equal(made.bridge.status.state, "pairing");

    await assert.rejects(
      owner().bridges.create({ key, name: "Kim's desktop again", workspace: fixture.slug }),
      CONFIRMED_ALREADY,
    );

    const other = await admin().bridges.create({ name: "Kim's tablet", workspace: fixture.slug });

    await assert.rejects(
      admin().bridges.pair({ bridge: other.bridge.id, key, workspace: fixture.slug }),
      CONFIRMED_ALREADY,
    );

    await assert.rejects(
      admin().bridges.create({ name: "KIM'S TABLET", workspace: fixture.slug }),
      {
        code: "CONFLICT",
        data: { reason: "name-taken" },
        message: /A bridge named "KIM'S TABLET" already exists/u,
      },
    );

    assert.equal(await statusCode(claim(key)), 400, "the key the page saw claims nothing");
    const token = await claimToken(secret);
    assert.equal(await statusCode(statusOf(token)), 200);
    assert.equal(await statusCode(claim(secret)), 400, "once");

    const again = randomBytes(32).toString("base64url");
    const rekey = createHash("sha256").update(again).digest("hex");
    await owner().bridges.pair({ bridge: made.bridge.id, key: rekey, workspace: fixture.slug });
    assert.equal(await statusCode(statusOf(token)), 401, "pairing again ends the old credential");
    await claimToken(again);
  });

  test("only owners and admins make or revoke one; an agent's ask waits for an approval", async () => {
    const memberUser = await addMember(fixture.workspaceId, "member", "Mo");

    await assert.rejects(
      sessionClientFor(memberUser).bridges.create({ name: "Mo's laptop", workspace: fixture.slug }),
      { code: "FORBIDDEN" },
    );

    await assert.rejects(
      routerClientFor(testKeyPrincipal(fixture, "write")).bridges.list({ workspace: fixture.slug }),
      { code: "FORBIDDEN" },
    );

    const { token } = await insertTestKey(fixture, "admin");

    await assert.rejects(
      asKey(token).bridges.create({
        name: "Agent's bridge",
        workspace: fixture.slug,
      }),
      { code: "PENDING_APPROVAL" },
    );
  });

  test("a local source reads a grid page in one round trip, writes with activity and Undo, and holds no password", async () => {
    const { bridge: made, token } = await pairBridge("Grid laptop");
    const vault = memoryVault();
    const pump = await startPump(token, vault);

    try {
      const { dataSource: created } = await owner().dataSources.connect({
        bridge: made.id,
        connection: { ...bridgedConnection, password },
        name: "Local deals",
        schemas: [schema],
        workspace: fixture.slug,
      });

      assert.equal(created.bridge?.status.state, "online");
      assert.equal(created.health.state, "ok", JSON.stringify(created.health));
      assert.deepEqual(vault.kept(), [password], "the typed password went to its computer");

      const stored = await db.query.dataSources.findFirst({ where: { id: created.id } });
      assert.equal(stored?.secrets, null);
      assert.ok(!("password" in stored.connection));

      const [{ left } = { left: -1 }] = await db
        .select({ left: sql<number>`count(*)::int` })
        .from(bridgeFrames)
        .where(eq(bridgeFrames.bridgeId, made.id));

      assert.equal(left, 0, "no frame that carried it is left");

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

      assert.equal(page.records.length, 50);
      assert.equal(reads.length, 2, "the page and its count, side by side");
      assert.equal(pump.counts.posts - mark.posts, 2, "each in one round trip");
      console.log(`[bridge] a 50-row page and its count through the bridge: ${ms.toFixed(0)} ms`);

      const [first] = page.records;
      assert.ok(first);
      const { fields } = await getObject(fixture.workspace, deals.slug);
      const titleField = fields.find((field) => field.slug === "title");
      assert.ok(titleField);

      const updated = await owner().records.update({
        object: deals.slug,
        records: [
          { recordId: first.id, values: { [titleField.id]: "Renamed through the bridge" } },
        ],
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
        .update(dataSources)
        .set({ accessMode: "read_only" })
        .where(eq(dataSources.id, created.id));
      await assert.rejects(
        owner().records.update({
          object: deals.slug,
          records: [{ recordId: first.id, values: { [titleField.id]: "Never written" } }],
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
        .update(dataSources)
        .set({ accessMode: "read_write" })
        .where(eq(dataSources.id, created.id));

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
        mcpServers: [],
        name: "Watch local deals",
        prompt: "Look at each deal.",
        trigger: {
          fields: [titleField.id],
          kind: "records",
          object: deals.slug,
          on: ["updated"],
        },
      });

      await queueRecordChanges(runtime, fixture.workspaceId, deals.id, [
        {
          body: {
            changes: [{ after: "B", before: "A", fieldId: titleField.id }],
            kind: "record_updated",
          },
          recordId: first.id,
        },
      ]);

      const runs = await db.query.agentSessions.findMany({ where: { automationId: watching.id } });
      const { automation: waiting } = await getAutomation(fixture.workspace, watching.id);
      assert.equal(runs.length, 0, "no run starts while its computer is away");
      assert.equal(waiting.queued, 1, "its change stays queued for when it's back");
    } finally {
      await pump.stop().catch(() => null);
    }
  });

  test("the console and TLS run on the bridge's computer, which asks for a password it lacks and keeps the one given", async () => {
    const { bridge: made, token } = await pairBridge("Relay laptop");

    const connection = {
      ...bridgedConnection,
      ca: TEST_CA,
      host: "localhost",
      port: tls.port,
      sslMode: "verify-full" as const,
    };

    const vault = memoryVault();
    const pump = await startPump(token, vault);

    try {
      const tested = await owner().dataSources.testConnection({
        bridge: made.id,
        connection,
        workspace: fixture.slug,
      });

      assert.equal(tested.ok ? null : tested.kind, "needs_password");
      assert.match(
        tested.ok ? "" : tested.message,
        new RegExp(
          `no password for localhost:${tls.port}: enter it, and it's kept on Relay laptop alone`,
          "u",
        ),
      );

      const blocked = await owner().dataSources.testConnection({
        bridge: made.id,
        connection: { ...connection, host: "169.254.169.254", sslMode: "disable" },
        workspace: fixture.slug,
      });

      assert.equal(blocked.ok ? null : blocked.kind, "blocked_host");
      assert.match(blocked.ok ? "" : blocked.message, /link-local|linkLocal/u);

      const refused = await owner().dataSources.testConnection({
        bridge: made.id,
        connection: { ...connection, password: `${password}-wrong` },
        workspace: fixture.slug,
      });

      assert.equal(refused.ok ? null : refused.kind, "needs_password");
      assert.match(
        refused.ok ? "" : refused.message,
        new RegExp(
          `whose database refused the password kept there for localhost:${tls.port} \\(.+\\): enter the right one, and it replaces it on Relay laptop`,
          "u",
        ),
      );

      const withPassword = await owner().dataSources.testConnection({
        bridge: made.id,
        connection: { ...connection, password },
        workspace: fixture.slug,
      });

      assert.equal(withPassword.ok, true, JSON.stringify(withPassword));
      assert.deepEqual(vault.kept(), [password]);

      const { dataSource: created } = await owner().dataSources.connect({
        bridge: made.id,
        connection,
        name: "Bridged",
        schemas: [schema],
        workspace: fixture.slug,
      });

      assert.equal(created.health.state, "ok", "it signs in with the password its computer kept");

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
        /reads 1 parameter \(\$1, …\) and params holds 0/u,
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

  test("one computer serves two databases, and asks for a password only when one is missing", async () => {
    const second = `crm_two_${randomBytes(4).toString("hex")}`;
    await customer.unsafe(`CREATE DATABASE "${second}"`);

    const other = postgres(sourceDatabaseUrl().replace(/\/[^/?]*(?=\?|$)/u, `/${second}`), {
      max: 1,
      onnotice: () => {},
    });

    await other.unsafe(`CREATE SCHEMA ${S}; ${DEALS(S)}`);
    await other.unsafe(`UPDATE ${S}.deals SET title = 'Other ' || id`);
    await other.end({ timeout: 1 });

    const { bridge: made, token } = await pairBridge("Two databases laptop");
    const vault = knowing();
    const pump = await startPump(token, vault);

    try {
      const { dataSource: first } = await owner().dataSources.connect({
        bridge: made.id,
        connection: bridgedConnection,
        name: "First database",
        schemas: [schema],
        workspace: fixture.slug,
      });

      await assert.rejects(
        owner().dataSources.connect({
          bridge: made.id,
          connection: { ...bridgedConnection, database: second },
          name: "Second database",
          schemas: [schema],
          workspace: fixture.slug,
        }),
        (error: Error) => {
          assert.match(
            error.message,
            /Second database is on Two databases laptop, which has no password for/u,
          );

          return true;
        },
      );

      const { dataSource: secondSource } = await owner().dataSources.connect({
        bridge: made.id,
        connection: { ...bridgedConnection, database: second, password },
        name: "Second database",
        schemas: [schema],
        workspace: fixture.slug,
      });

      const { objects } = await owner().objects.list({ workspace: fixture.slug });

      const dealsOf = (sourceId: string) =>
        objects.find(
          (object) => object.dataSourceId === sourceId && object.sourceTable === "deals",
        );

      const [one, two] = [dealsOf(first.id), dealsOf(secondSource.id)];
      assert.ok(one && two);

      const pages = await Promise.all(
        [one, two].map(
          async (object) =>
            await owner().records.list({ limit: 1, object: object.slug, workspace: fixture.slug }),
        ),
      );

      assert.deepEqual(
        pages.map((page) => page.records.length),
        [1, 1],
      );
      assert.notDeepEqual(
        pages[0]?.records[0],
        pages[1]?.records[0],
        "each its own database's rows",
      );
      assert.ok(
        pump.lines.some((line) => line.includes(`on ${second} at ${login.host}:${login.port}`)),
      );

      const { bridges: listed } = await owner().bridges.list({ workspace: fixture.slug });
      assert.deepEqual(
        listed.find(({ id }) => id === made.id)?.dataSources.map(({ name }) => name),
        ["First database", "Second database"],
      );

      const answered = await statusOf(token);
      const standing = bridgeStandingSchema.parse(await answered.json());
      assert.deepEqual(
        standing.dataSources.map((source) => source.database),
        [login.database, second],
      );

      const forgetful = memoryVault();
      await pump.stop();
      const again = await startPump(token, forgetful);

      try {
        await assert.rejects(
          owner().records.list({ limit: 1, object: two.slug, workspace: fixture.slug }),
          (error: Error) => {
            assert.deepEqual(passwordAskOf(error), { dataSource: secondSource.id });

            return true;
          },
        );

        const { dataSource: given } = await owner().dataSources.setPassword({
          dataSource: secondSource.id,
          password,
          workspace: fixture.slug,
        });

        assert.equal(given.health.state, "ok", JSON.stringify(given.health));
        assert.deepEqual(forgetful.kept(), [password]);

        const read = await owner().records.list({
          limit: 1,
          object: two.slug,
          workspace: fixture.slug,
        });

        assert.equal(read.records.length, 1);

        const stored = await db.query.dataSources.findFirst({ where: { id: secondSource.id } });
        assert.equal(stored?.secrets, null);
        assert.ok(!("password" in stored.connection));
      } finally {
        await again.stop();
      }
    } finally {
      await pump.stop();
      await customer.unsafe(`DROP DATABASE IF EXISTS "${second}" WITH (FORCE)`);
    }
  });

  test("an old bridge is refused with the update message, never a hang, and its sources say why", async () => {
    const { bridge: made, token } = await pairBridge("Old laptop");

    const pump = await startPump(token, knowing());

    try {
      await owner().dataSources.connect({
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

    const { bridges: listed } = await owner().bridges.list({ workspace: fixture.slug });
    assert.equal(listed.find(({ id }) => id === made.id)?.status.state, "outdated");

    await assert.rejects(
      owner().sql.query({
        dataSource: "Through an old bridge",
        sql: "select 1",
        workspace: fixture.slug,
      }),
      /is on Old laptop, whose bridge is out of date: update it there/u,
    );

    const again = await admin().bridges.pair({ bridge: made.id, workspace: fixture.slug });
    await claimToken(again.pairing.code);
    const { bridges: repaired } = await owner().bridges.list({ workspace: fixture.slug });

    assert.deepEqual(
      repaired.find(({ id }) => id === made.id)?.status,
      { lastSeenAt: null, state: "offline" },
      "a new pairing carries nothing of the computer it replaced",
    );
  });

  test("a copy to or from a local source runs on its computer, a cloud side's login sent only to it", async () => {
    const cloudSchema = `crm_cloud_${randomBytes(4).toString("hex")}`;
    const copiedSchema = `crm_back_${randomBytes(4).toString("hex")}`;
    await customer.unsafe(`CREATE SCHEMA "${cloudSchema}"; CREATE SCHEMA "${copiedSchema}"`);

    const { bridge: made, token } = await pairBridge("Copy laptop");

    const pump = await startPump(token, knowing());

    try {
      const local = await owner().dataSources.connect({
        bridge: made.id,
        connection: bridgedConnection,
        name: "Local for copies",
        schemas: [schema, copiedSchema],
        workspace: fixture.slug,
      });

      const cloud = await owner().dataSources.connect({
        bridge: null,
        connection: { ...login, ca: null, password, sslMode: "disable" },
        name: "Cloud for copies",
        schemas: [cloudSchema],
        workspace: fixture.slug,
      });

      await db
        .update(dataSources)
        .set({ accessMode: "schema_write" })
        .where(and(eq(dataSources.workspaceId, fixture.workspaceId)));

      const toCloud = await owner().tableCopies.create({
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

      const bridgeRow = await db.query.bridges.findFirst({ where: { id: made.id } });
      assert.ok(bridgeRow);

      const late = await Promise.all([
        reportBridgedCopy(bridgeRow, { copy: up.id, kind: "progress", rows: [1] }),
        reportBridgedCopy(bridgeRow, { copy: up.id, error: "late", kind: "finished", rows: [1] }),
      ]);

      assert.deepEqual(
        late.map((answer) => (answer.kind === "refused" ? answer.status : answer.kind)),
        [409, 409],
      );

      const { copy: ended } = await getTableCopy(fixture.workspace, up.id);
      assert.deepEqual(
        [ended.state, ended.error, ended.tables.map((table) => table.rows)],
        ["succeeded", null, [60]],
        "an ended copy's late reports change nothing",
      );

      const back = await owner().tableCopies.create({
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

  test("two Macs of one name are two bridges: neither's sources move, and one online is replaced only on confirmation", async () => {
    const { bridge: first, token: firstToken } = await pairBridge("MacBook Pro");
    const pump = await startPump(firstToken, knowing());

    try {
      await until(async () => {
        const polled = await owner().bridges.list({ workspace: fixture.slug });

        return polled.bridges.find((each) => each.id === first.id)?.status.state === "online";
      }, "the first Mac polls");

      await owner().dataSources.connect({
        bridge: first.id,
        connection: bridgedConnection,
        name: "On the first Mac",
        schemas: [schema],
        workspace: fixture.slug,
      });

      const listed = await owner().bridges.list({ workspace: fixture.slug });

      const name = uniqueComputerName(
        "MacBook Pro",
        listed.bridges.map((each) => each.name),
      );

      assert.equal(name, "MacBook Pro (2)");

      const { bridge: second, token: secondToken } = await pairBridge(name);
      assert.notEqual(second.id, first.id);

      await assert.rejects(
        owner().bridges.pair({ bridge: first.id, workspace: fixture.slug }),
        (error: Error) => {
          assert.equal(refusalReasonOf(error), "bridge-online");
          assert.match(error.message, /MacBook Pro is online now, serving On the first Mac/u);

          return true;
        },
      );

      assert.equal(await statusCode(statusOf(firstToken)), 200, "the first Mac still serves");
      assert.equal(await statusCode(statusOf(secondToken)), 200);

      const served = await owner().bridges.list({ workspace: fixture.slug });

      const sourcesOf = (id: string) =>
        served.bridges.find((each) => each.id === id)?.dataSources.map((source) => source.name);

      assert.deepEqual(sourcesOf(first.id), ["On the first Mac"]);
      assert.deepEqual(sourcesOf(second.id), []);

      const replaced = await owner().bridges.pair({
        bridge: first.id,
        replaceOnline: true,
        workspace: fixture.slug,
      });

      assert.equal(replaced.bridge.status.state, "pairing");
      assert.equal(await statusCode(statusOf(firstToken)), 401, "confirmed, it is replaced");
    } finally {
      await pump.stop();
    }
  });

  test("revoking stops its credential; a bridge in use stays, so its source still names it", async () => {
    const { bridge: made, token } = await pairBridge("Revoked laptop");

    const pump = await startPump(token, knowing());

    try {
      await owner().dataSources.connect({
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

    const unused = await owner().bridges.create({ name: "Unused", workspace: fixture.slug });

    assert.deepEqual(
      await owner().bridges.revoke({ bridge: unused.bridge.id, workspace: fixture.slug }),
      { bridge: null },
    );
  });

  test("a computer gives up its own pairing: an unused bridge goes, one in use stays revoked", async () => {
    const unused = await pairBridge("Given-up laptop", admin());
    assert.equal(await statusCode(unpair(unused.token)), 204);
    const { bridges: afterUnused } = await owner().bridges.list({ workspace: fixture.slug });
    assert.equal(
      afterUnused.find(({ id }) => id === unused.bridge.id),
      undefined,
    );

    const { bridge: made, token } = await pairBridge("Given-up used laptop", admin());
    const pump = await startPump(token, knowing());

    try {
      await owner().dataSources.connect({
        bridge: made.id,
        connection: bridgedConnection,
        name: "Through a given-up bridge",
        schemas: [schema],
        workspace: fixture.slug,
      });
    } finally {
      await pump.stop();
    }

    assert.equal(await statusCode(unpair(token)), 204);
    const { bridges: afterUsed } = await owner().bridges.list({ workspace: fixture.slug });
    assert.equal(afterUsed.find(({ id }) => id === made.id)?.status.state, "revoked");
    assert.equal(await statusCode(statusOf(token)), 401);
  });

  test("a superseded computer's unpair leaves the pairing made since", async () => {
    const { bridge: made, token } = await pairBridge("Superseded laptop", admin());
    const stale = await authenticateBridge(bridgeRequest(token, "unpair").headers);
    assert.ok(stale);

    await admin().bridges.pair({ bridge: made.id, workspace: fixture.slug });
    assert.equal(await retireBridge(stale.row, "computer"), "superseded");

    const { bridges: listed } = await owner().bridges.list({ workspace: fixture.slug });
    assert.equal(listed.find(({ id }) => id === made.id)?.status.state, "pairing");
  });

  test("a bridge stops working once the member who paired it leaves", async () => {
    const adminUser = await addMember(fixture.workspaceId, "admin", "Ada");

    const made = await sessionClientFor(adminUser).bridges.create({
      name: "Ada's laptop",
      workspace: fixture.slug,
    });

    const token = await claimToken(made.pairing.code);
    assert.equal(await statusCode(statusOf(token)), 200);

    await db
      .delete(members)
      .where(and(eq(members.workspaceId, fixture.workspaceId), eq(members.userId, adminUser)));

    assert.equal(await statusCode(statusOf(token)), 401);

    const { bridges: listed } = await owner().bridges.list({ workspace: fixture.slug });
    assert.deepEqual(listed.find(({ id }) => id === made.bridge.id)?.status, {
      state: "owner_left",
    });
  });

  test("frames are read once, a post over its cap or garbled is refused, and old ones are pruned", async () => {
    const { bridge: made, token } = await pairBridge("Frames laptop");

    const relay = { id: made.id, workspaceId: fixture.workspaceId };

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
      .update(bridgeFrames)
      .set({ createdAt: sql`now() - interval '1 hour'` })
      .where(eq(bridgeFrames.bridgeId, made.id));
    assert.equal(await pruneFrames(relay), 1);

    const poll = await servePoll(
      bridgeRequest(token, "poll", { method: "POST", signal: AbortSignal.timeout(200) }),
    );

    assert.equal(poll.status, 200);
    const seen = await db.query.bridges.findFirst({ where: { id: made.id } });
    assert.ok(seen?.lastSeenAt && seen.onlineUntil && seen.onlineUntil > new Date());
    await poll.body?.cancel();
    await db.update(bridges).set({ onlineUntil: null }).where(eq(bridges.id, made.id));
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
  const { serveFrames } = await import("./bridge-endpoints.ts");

  return await serveFrames(bridgeRequest(token, "frames", { body, method: "POST" }));
};
