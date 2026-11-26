import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { RPCHandler } from "@orpc/server/fetch";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members, sessions } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { lastWorkspaceIdOf } from "../auth/auth-schema";
import { appRouter } from "../root-router";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, sessionOf, signUp } from "../testing/people";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { NOT_A_MEMBER_MESSAGE, resolveWorkspace } from "./resolve-workspace";

after(closeTestPools);

const rpcErrorSchema = z.object({ json: z.object({ code: z.string(), message: z.string() }) });

describe("the workspace a session's request names", { skip: dbSuiteSkip }, () => {
  let carol: TestWorkspace;
  let shared: TestWorkspace;
  let stranger: TestWorkspace;

  const carolsSession = (lastUsed: string | null = carol.workspaceId) =>
    fakeSession({ lastWorkspaceId: lastUsed, name: "Carol", userId: carol.userId });

  const resolve = (requested: string | null, lastUsed?: string | null) =>
    resolveWorkspace({ kind: "user", session: carolsSession(lastUsed) }, requested);

  before(async () => {
    carol = await createTestWorkspace("Carol");
    shared = await createTestWorkspace("Shared");
    stranger = await createTestWorkspace("Stranger");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "member",
      userId: carol.userId,
      workspaceId: shared.workspaceId,
    });
  });

  after(async () => {
    await carol.remove();
    await shared.remove();
    await stranger.remove();
  });

  test("acts in the workspace it names, as a member there, whichever was used last", async () => {
    for (const lastUsed of [carol.workspaceId, shared.workspaceId, null]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      const own = await resolve(carol.slug, lastUsed);
      assert.deepEqual([own.workspaceId, own.role], [carol.workspaceId, "owner"]);
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      const joined = await resolve(shared.slug, lastUsed);
      assert.deepEqual([joined.workspaceId, joined.role], [shared.workspaceId, "member"]);
    }
  });

  test("one the person isn't in is FORBIDDEN, whether it exists or not; none named is BAD_REQUEST", async () => {
    for (const slug of [stranger.slug, "nowhere-abcdef", carol.workspaceId]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await assert.rejects(resolve(slug), {
        code: "FORBIDDEN",
        data: { reason: "not-a-member" },
        message: NOT_A_MEMBER_MESSAGE,
      });
    }

    await assert.rejects(resolve(null), {
      code: "BAD_REQUEST",
      message: "Name the workspace this call is for: its slug, as the input's workspace.",
    });
  });

  test("over RPC, the input names the workspace", async () => {
    const handler = new RPCHandler(appRouter);

    const call = async (workspace: string | null) => {
      const headers = new Headers({ "content-type": "application/json" });

      const { response } = await handler.handle(
        new Request("http://localhost/api/orpc/workspaces/get", {
          body: JSON.stringify({ json: workspace === null ? {} : { workspace } }),
          headers,
          method: "POST",
        }),
        {
          context: { headers, principal: { kind: "user", session: carolsSession() } },
          prefix: "/api/orpc",
        },
      );

      assert.ok(response);
      const body: unknown = await response.json();

      return { body, status: response.status };
    };

    const inShared = await call(shared.slug);
    assert.equal(inShared.status, 200);
    assert.match(JSON.stringify(inShared.body), new RegExp(shared.workspaceId, "u"));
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
    const signedIn = await sessionOf(person);

    const versionOf = async () => {
      const [row] = await db
        .select({ version: sql<string>`xmin::text` })
        .from(sessions)
        .where(eq(sessions.id, signedIn.session.id));

      return row?.version;
    };

    const resolveAs = async () =>
      resolveWorkspace({ kind: "user", session: await sessionOf(person) }, person.slug);

    const fresh = await versionOf();
    await resolveAs();
    const recorded = await sessionOf(person);
    assert.equal(lastWorkspaceIdOf(recorded.session), person.workspaceId);
    const written = await versionOf();
    assert.notEqual(written, fresh, "the first request records it");
    await resolveAs();
    await resolveAs();
    assert.equal(await versionOf(), written, "requests in the same workspace write nothing");
  });
});
