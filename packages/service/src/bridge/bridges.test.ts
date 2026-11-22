import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { closeFrame, MAX_BODY_BYTES } from "@repo/contract/bridge/bridge-frames";
import { bridgeClaimSchema } from "@repo/contract/bridge/bridge-schema";
import { and, eq, like, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridge, bridgeFrame } from "@repo/db/drizzle-schema";
import { member, rateLimit } from "@repo/db/drizzle-schema-auth";

import { customerDatabaseUrl, customerEndpoint } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { targetOf } from "../testing/pg-proxy";
import { routerClientFor, sessionClientFor } from "../testing/router-client";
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
import { postFrames, startPump } from "./bridge-pump.test-utils";
import { pruneFrames, sendFrames, takeFrames } from "./relay";
import { closeRelayListener } from "./relay-listener";

const APP = "http://bridge.test";

const claim = (code: string) =>
  serveClaim(
    new Request(`${APP}/api/bridge/pair`, {
      body: JSON.stringify({ code }),
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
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

const statusOf = (token: string) =>
  serveStatus(
    new Request(`${APP}/api/bridge/status`, { headers: { authorization: `Bearer ${token}` } }),
  );

const TUNNEL = "1f0e2d3c-4b5a-4968-8776-655443322110";

describe("bridges", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let tls: TlsServer;

  const owner = () => sessionClientFor(fixture.userId);

  const pairBridge = async (name: string, target: { host: string; port: number }) => {
    const made = await owner().bridges.create({ ...target, name, workspace: fixture.slug });

    return { bridge: made.bridge, token: await claimToken(made.pairing.code) };
  };

  before(async () => {
    await db.delete(rateLimit).where(like(rateLimit.key, "%|bridge.claim"));
    fixture = await createTestWorkspace();
    tls = await startTlsServer(targetOf(customerDatabaseUrl()));
  });

  after(async () => {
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

  test("relays the grid, the SQL console and TLS through the bridge, and refuses at once once it stops", async () => {
    const { password, ...login } = customerEndpoint();

    const { bridge: made, token } = await pairBridge("Relay laptop", {
      host: "localhost",
      port: tls.port,
    });

    const pump = startPump(token, { host: "127.0.0.1", port: tls.port });

    try {
      const connection = {
        ...login,
        ca: TEST_CA,
        host: "localhost",
        password,
        port: tls.port,
        sslMode: "verify-full" as const,
      };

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

      const tested = await owner().dataSources.testConnection({
        bridge: made.id,
        connection,
        workspace: fixture.slug,
      });

      assert.ok(tested.ok, JSON.stringify(tested));

      const { dataSource } = await owner().dataSources.create({
        bridge: made.id,
        connection,
        name: "Bridged",
        schemas: ["public"],
        workspace: fixture.slug,
      });

      assert.equal(dataSource.bridge?.status.state, "online");
      assert.equal(dataSource.health.state, "ok");

      const { objects } = await owner().objects.list({ workspace: fixture.slug });

      const waitlist = objects.find(
        (object) => object.dataSourceId === dataSource.id && object.sourceTable === "waitlist",
      );

      assert.ok(waitlist);

      const page = await owner().records.list({ object: waitlist.slug, workspace: fixture.slug });
      assert.ok(Array.isArray(page.rows));

      const started = performance.now();

      const answer = await owner().sql.query({
        dataSource: dataSource.id,
        sql: "select current_setting('ssl_library', true) as library, 41 + 1 as answer",
        workspace: fixture.slug,
      });

      const ms = performance.now() - started;
      assert.deepEqual(answer.rows.at(0)?.at(1), "42");
      assert.ok(pump.counts.opened >= 2, `${pump.counts.opened} tunnels`);
      console.log(`[bridge] a console query through the relay: ${ms.toFixed(0)} ms`);

      await pump.stop();

      const offline = await owner().dataSources.get({
        dataSource: dataSource.id,
        workspace: fixture.slug,
      });

      assert.equal(offline.dataSource.health.state, "bridge_offline");

      await assert.rejects(
        owner().sql.query({ dataSource: dataSource.id, sql: "select 1", workspace: fixture.slug }),
        (error: Error) => {
          assert.match(error.message, /^Bridged's bridge is offline\./u);
          assert.equal("code" in error && error.code, "PRECONDITION_FAILED");

          return true;
        },
      );

      const result = await owner().dataSources.test({
        dataSource: dataSource.id,
        workspace: fixture.slug,
      });

      assert.deepEqual(result.ok ? null : result.kind, "bridge_offline");
    } finally {
      await pump.stop().catch(() => null);
    }
  });

  test("revoking stops its credential; a bridge in use stays, so its source still names it", async () => {
    const { bridge: made, token } = await pairBridge("Revoked laptop", {
      host: "localhost",
      port: 5432,
    });

    const { password, ...login } = customerEndpoint();
    const pump = startPump(token, targetOf(customerDatabaseUrl()));

    try {
      await owner().dataSources.create({
        bridge: made.id,
        connection: {
          ...login,
          ca: null,
          host: "localhost",
          password,
          port: 5432,
          sslMode: "disable",
        },
        name: "Through revoked",
        schemas: ["public"],
        workspace: fixture.slug,
      });
    } finally {
      await pump.stop();
    }

    const revoked = await owner().bridges.revoke({ bridge: made.name, workspace: fixture.slug });
    assert.equal(revoked.bridge?.status.state, "revoked");
    assert.equal(await statusCode(statusOf(token)), 401);

    const { dataSource } = await owner().dataSources.get({
      dataSource: "Through revoked",
      workspace: fixture.slug,
    });

    assert.match(
      dataSource.health.state === "bridge_offline" ? dataSource.health.message : "",
      /was revoked: pair it again/u,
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
      {
        bridge: null,
      },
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
      new Request(`${APP}/api/bridge/poll`, {
        headers: { authorization: `Bearer ${token}` },
        method: "POST",
        signal: AbortSignal.timeout(200),
      }),
    );

    assert.equal(poll.status, 200);
    const seen = await db.query.bridge.findFirst({ where: { id: made.id } });
    assert.ok(seen?.lastSeenAt && seen.onlineUntil && seen.onlineUntil > new Date());
    await poll.body?.cancel();
    await db.update(bridge).set({ onlineUntil: null }).where(eq(bridge.id, made.id));
  });
});

const serveFramesOf = async (token: string, body: Uint8Array) => {
  const { serveFrames } = await import("./bridge-endpoints");

  return await serveFrames(
    new Request(`${APP}/api/bridge/frames`, {
      body,
      headers: { authorization: `Bearer ${token}` },
      method: "POST",
    }),
  );
};
