import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import {
  STALE_WORKSPACE_REASON,
  WORKSPACE_HEADER,
} from "@repo/contract/workspace/workspace-contract";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";
import { RPCHandler } from "@orpc/server/fetch";
import { z } from "zod";

import type { Session } from "../auth/auth";
import { appRouter } from "../root-router";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { resolveWorkspace } from "./resolve-workspace";

/**
 * A request from a tab showing another workspace than the session's is refused (CONFLICT) and
 * never acts there; the message says whether the person still belongs to the tab's workspace.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const STILL_A_MEMBER =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";
const NO_LONGER_A_MEMBER =
  "This tab is showing a workspace you're no longer a member of. Reload the page.";

/** An error as the RPC protocol serializes it. */
const rpcErrorSchema = z.object({
  json: z.object({ code: z.string(), data: z.unknown().optional(), message: z.string() }),
});

const conflict = (message: string) => (error: Error) =>
  "code" in error && error.code === "CONFLICT" && error.message === message;

/** A session of `person`, active in `activeOrganizationId`. */
const sessionOf = (person: TestWorkspace, activeOrganizationId: string): Session => {
  const now = new Date();
  const id = randomUUID();
  // The organization plugin's field isn't in better-auth's inferred session type.
  const session = {
    activeOrganizationId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    id,
    ipAddress: null,
    token: id,
    updatedAt: now,
    userAgent: null,
    userId: person.userId,
  };
  const user = {
    createdAt: now,
    email: `${person.userId}@example.com`,
    emailVerified: true,
    id: person.userId,
    image: null,
    name: "Carol",
    updatedAt: now,
  };
  return { session, user };
};

describe("a tab showing another workspace", { skip }, () => {
  let carol: TestWorkspace;
  let team: TestWorkspace;

  const resolve = (expectedOrganizationId: string | null) =>
    resolveWorkspace(
      { kind: "session", session: sessionOf(carol, carol.organizationId) },
      expectedOrganizationId,
    );

  before(async () => {
    carol = await createTestWorkspace("Carol");
    team = await createTestWorkspace("Team");
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: team.organizationId,
      role: "member",
      userId: carol.userId,
    });
  });

  after(async () => {
    await carol.remove();
    await team.remove();
    await closeTestPools();
  });

  test("one the person still belongs to: refused, without saying they left", async () => {
    await assert.rejects(resolve(team.organizationId), conflict(STILL_A_MEMBER));
  });

  test("the browser can tell the stale-tab CONFLICT from other CONFLICTs", async () => {
    const handler = new RPCHandler(appRouter);
    /** Calls `procedure` over RPC as Carol, from a tab showing `tabOrganizationId`. */
    const call = async (
      procedure: string,
      json: Readonly<Record<string, string>>,
      tabOrganizationId: string,
    ) => {
      const headers = new Headers({
        "content-type": "application/json",
        [WORKSPACE_HEADER]: tabOrganizationId,
      });
      const { response } = await handler.handle(
        new Request(`http://localhost/api/orpc/${procedure}`, {
          body: JSON.stringify({ json }),
          headers,
          method: "POST",
        }),
        {
          context: {
            db,
            headers,
            principal: { kind: "session", session: sessionOf(carol, carol.organizationId) },
          },
          prefix: "/api/orpc",
        },
      );
      assert.ok(response);
      const body: unknown = await response.json();
      return { body, status: response.status };
    };

    const stale = await call("workspace/members", {}, team.organizationId);
    assert.equal(stale.status, 409);
    assert.deepEqual(stale.body, {
      json: {
        code: "CONFLICT",
        data: { reason: STALE_WORKSPACE_REASON },
        defined: false,
        message: STILL_A_MEMBER,
      },
    });

    // Carol is an owner of her own workspace; a taken data-source name is a CONFLICT too.
    await db.insert(dataSource).values({
      kind: "postgres",
      name: "Warehouse",
      nameKey: nameKey("Warehouse"),
      organizationId: carol.organizationId,
    });
    const taken = await call(
      "dataSources/create",
      {
        database: "crm",
        host: "db.example.com",
        name: "Warehouse",
        password: "secret",
        username: "reader",
      },
      carol.organizationId,
    );
    assert.equal(taken.status, 409);
    const { json: error } = rpcErrorSchema.parse(taken.body);
    assert.equal(error.code, "CONFLICT");
    assert.equal(error.data, undefined, "no reason on an unrelated CONFLICT");
  });

  test("no header, or the session's own workspace: acts there", async () => {
    const unlabeled = await resolve(null);
    assert.equal(unlabeled.organizationId, carol.organizationId);
    const own = await resolve(carol.organizationId);
    assert.equal(own.organizationId, carol.organizationId);
  });

  test("one the person was removed from: refused, saying so", async () => {
    await db
      .delete(member)
      .where(and(eq(member.organizationId, team.organizationId), eq(member.userId, carol.userId)));
    await assert.rejects(resolve(team.organizationId), conflict(NO_LONGER_A_MEMBER));
  });
});
