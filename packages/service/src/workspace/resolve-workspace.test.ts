import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { NOT_A_MEMBER_REASON } from "@repo/contract/error-data";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member } from "@repo/db/drizzle-schema-auth";
import { RPCHandler } from "@orpc/server/fetch";
import { z } from "zod";

import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, sessionOf, signUp } from "../testing/people";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { NOT_A_MEMBER_MESSAGE, resolveWorkspace } from "./resolve-workspace";

/**
 * A signed-in person's request acts in the workspace it names by slug (a page's URL, or the
 * header its calls carry), once the person is checked to be a member there: whichever workspace
 * they used last, and never another. One they aren't in is FORBIDDEN, whether it exists or not.
 */

after(closeTestPools);

/** An error as the RPC protocol serializes it. */
const rpcErrorSchema = z.object({ json: z.object({ code: z.string(), message: z.string() }) });

describe("the workspace a session's request names", { skip: dbSuiteSkip }, () => {
  let carol: TestWorkspace;
  let team: TestWorkspace;
  let stranger: TestWorkspace;

  /** Carol's session, which used `lastUsed` last. */
  const carolsSession = (lastUsed: string | null = carol.organizationId) =>
    fakeSession({ activeOrganizationId: lastUsed, name: "Carol", userId: carol.userId });

  const resolve = (requested: string | null, lastUsed?: string | null) =>
    resolveWorkspace({ kind: "session", session: carolsSession(lastUsed) }, requested);

  before(async () => {
    carol = await createTestWorkspace("Carol");
    team = await createTestWorkspace("Team");
    stranger = await createTestWorkspace("Stranger");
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
    await stranger.remove();
  });

  test("acts in the workspace it names, as a member there, whichever was used last", async () => {
    for (const lastUsed of [carol.organizationId, team.organizationId, null]) {
      const own = await resolve(carol.slug, lastUsed);
      assert.deepEqual([own.organizationId, own.role], [carol.organizationId, "owner"]);
      const joined = await resolve(team.slug, lastUsed);
      assert.deepEqual([joined.organizationId, joined.role], [team.organizationId, "member"]);
    }
  });

  test("one the person isn't in is FORBIDDEN, whether it exists or not; none named is BAD_REQUEST", async () => {
    for (const slug of [stranger.slug, "nowhere-abcdef", carol.organizationId]) {
      await assert.rejects(resolve(slug), {
        code: "FORBIDDEN",
        data: { reason: NOT_A_MEMBER_REASON },
        message: NOT_A_MEMBER_MESSAGE,
      });
    }
    await assert.rejects(resolve(null), {
      code: "BAD_REQUEST",
      message: `Name the workspace this call is for: its slug in the ${WORKSPACE_HEADER} header.`,
    });
  });

  test("over RPC, the browser's header names the workspace", async () => {
    const handler = new RPCHandler(appRouter);
    /** Calls `workspace.get` over RPC as Carol, from a page of `workspace` (none: no header). */
    const call = async (workspace: string | null) => {
      const headers = new Headers({ "content-type": "application/json" });
      if (workspace !== null) {
        headers.set(WORKSPACE_HEADER, workspace);
      }
      const { response } = await handler.handle(
        new Request("http://localhost/api/orpc/workspace/get", {
          body: JSON.stringify({ json: {} }),
          headers,
          method: "POST",
        }),
        {
          context: { headers, principal: { kind: "session", session: carolsSession() } },
          prefix: "/api/orpc",
        },
      );
      assert.ok(response);
      const body: unknown = await response.json();
      return { body, status: response.status };
    };

    const inTeam = await call(team.slug);
    assert.equal(inTeam.status, 200);
    assert.match(JSON.stringify(inTeam.body), new RegExp(team.organizationId, "u"));
    const elsewhere = await call(stranger.slug);
    assert.equal(elsewhere.status, 403);
    assert.deepEqual(rpcErrorSchema.parse(elsewhere.body).json, {
      code: "FORBIDDEN",
      message: NOT_A_MEMBER_MESSAGE,
    });
    const unnamed = await call(null);
    assert.equal(unnamed.status, 400);
  });
});

describe("the workspace a session used last", { skip: dbSuiteSkip }, () => {
  const people: SignedUpPerson[] = [];

  after(() => removePeople(people.map((person) => person.id)));

  test("is recorded on the session, written only when it changes", async () => {
    const person = await signUp("Lu Lastused");
    people.push(person);
    const { session } = await sessionOf(person);
    /** The session row's version: every UPDATE of it makes a new one. */
    const versionOf = async () => {
      const [row] = await db.execute<{ version: string }>(
        sql`SELECT xmin::text AS "version" FROM "session" WHERE id = ${session.id}`,
      );
      return row?.version;
    };
    const resolveAs = async () =>
      resolveWorkspace({ kind: "session", session: await sessionOf(person) }, person.slug);

    const fresh = await versionOf();
    await resolveAs();
    const recorded = await sessionOf(person);
    assert.equal(
      "activeOrganizationId" in recorded.session ? recorded.session.activeOrganizationId : null,
      person.organizationId,
    );
    const written = await versionOf();
    assert.notEqual(written, fresh, "the first request records it");
    await resolveAs();
    await resolveAs();
    assert.equal(await versionOf(), written, "requests in the same workspace write nothing");
  });
});
