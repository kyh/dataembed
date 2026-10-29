import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { NAME_TAKEN_REASON } from "@repo/contract/error-data";
import {
  STALE_WORKSPACE_REASON,
  WORKSPACE_HEADER,
} from "@repo/contract/workspace/workspace-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";
import { RPCHandler } from "@orpc/server/fetch";
import { z } from "zod";

import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { resolveWorkspace } from "./resolve-workspace";

/**
 * A request from a tab showing another workspace than the session's is refused (CONFLICT) and
 * never acts there; the message says whether the person still belongs to the tab's workspace.
 */
const STILL_A_MEMBER =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";

/** An error as the RPC protocol serializes it. */
const rpcErrorSchema = z.object({
  json: z.object({ code: z.string(), data: z.unknown().optional(), message: z.string() }),
});

describe("a tab showing another workspace", { skip: dbSuiteSkip }, () => {
  let carol: TestWorkspace;
  let team: TestWorkspace;

  const resolve = (expectedOrganizationId: string | null) =>
    resolveWorkspace(
      {
        kind: "session",
        session: fakeSession({
          activeOrganizationId: carol.organizationId,
          name: "Carol",
          userId: carol.userId,
        }),
      },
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
    await assert.rejects(resolve(team.organizationId), {
      code: "CONFLICT",
      message: STILL_A_MEMBER,
    });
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
        [WORKSPACE_HEADER]: tabOrganizationId,
        "content-type": "application/json",
      });
      const { response } = await handler.handle(
        new Request(`http://localhost/api/orpc/${procedure}`, {
          body: JSON.stringify({ json }),
          headers,
          method: "POST",
        }),
        {
          context: {
            headers,
            principal: {
              kind: "session",
              session: fakeSession({
                activeOrganizationId: carol.organizationId,
                name: "Carol",
                userId: carol.userId,
              }),
            },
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
    assert.deepEqual(error.data, { reason: NAME_TAKEN_REASON }, "a taken name, not a stale tab");
  });

  test("no header, or the session's own workspace: acts there", async () => {
    const unlabeled = await resolve(null);
    assert.equal(unlabeled.organizationId, carol.organizationId);
    const own = await resolve(carol.organizationId);
    assert.equal(own.organizationId, carol.organizationId);
  });
});
