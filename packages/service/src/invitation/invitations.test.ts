import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { STORED_INVITATION_STATUSES } from "@repo/contract/invitation/invitation-schema";
import type { SQL } from "@repo/db";
import { and, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitations } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, hasCode, violatesCheck } from "../testing/errors.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import {
  assertOpen,
  AWAITING_ANSWER,
  closeInvitations,
  invitationStatusAt,
  openAt,
} from "./invitations.ts";

type StoredStatus = (typeof invitations.$inferSelect)["status"];

const NOW = new Date("2026-06-01T12:00:00Z");
const DAY_MS = 86_400_000;
const PAST = new Date(NOW.getTime() - DAY_MS);
const FUTURE = new Date(NOW.getTime() + DAY_MS);

const storedOf = async (id: string) => {
  const row = await db.query.invitations.findFirst({ where: { id } });

  return row?.status;
};

const matching = async (ids: readonly string[], which: SQL | undefined) => {
  const found = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(and(inArray(invitations.id, [...ids]), which));

  return found.map(({ id }) => id).toSorted();
};

const ANSWERED = ["accepted", "declined", "revoked"] as const;

describe("invitationStatusAt", () => {
  test("a pending invitation is open until its term ends, and expired from that moment", () => {
    assert.equal(invitationStatusAt({ expiresAt: FUTURE, status: "pending" }, NOW), "open");
    assert.equal(invitationStatusAt({ expiresAt: NOW, status: "pending" }, NOW), "expired");
    assert.equal(invitationStatusAt({ expiresAt: PAST, status: "pending" }, NOW), "expired");
  });

  test("an answered one reads as it was stored, whatever its term", () => {
    for (const status of ANSWERED) {
      for (const expiresAt of [PAST, FUTURE]) {
        assert.equal(invitationStatusAt({ expiresAt, status }, NOW), status, status);
      }
    }
  });

  test("only an open one may be answered; any other is a decision already taken", () => {
    assert.doesNotThrow(() => {
      assertOpen({ expiresAt: FUTURE, status: "pending" }, NOW);
    });
    assert.throws(
      () => {
        assertOpen({ expiresAt: NOW, status: "pending" }, NOW);
      },
      hasCode("CONFLICT", /expired/u),
    );
    assert.throws(
      () => {
        assertOpen({ expiresAt: FUTURE, status: "declined" }, NOW);
      },
      hasCode("CONFLICT", /declined/u),
    );
  });
});

describe("invitation rows", { skip: dbSuiteSkip }, () => {
  let workspace: TestWorkspace;
  let elsewhere: TestWorkspace;

  before(async () => {
    workspace = await createTestWorkspace("Ivy Inviter");
    elsewhere = await createTestWorkspace("Otto Other");
  });

  after(async () => {
    await workspace.remove();
    await elsewhere.remove();
    await closeTestPools();
  });

  const insert = async (
    values: { email?: string; expiresAt: Date; status: StoredStatus },
    into: TestWorkspace = workspace,
  ) => {
    const id = randomUUID();
    await db.insert(invitations).values({
      email: values.email ?? `${id}@example.com`,
      expiresAt: values.expiresAt,
      id,
      inviterId: into.userId,
      role: "member",
      status: values.status,
      workspaceId: into.workspaceId,
    });

    return id;
  };

  test("the SQL reads each row as invitationStatusAt does", async () => {
    const rows = await Promise.all(
      STORED_INVITATION_STATUSES.flatMap((status) =>
        [PAST, FUTURE].map(async (expiresAt) => ({
          id: await insert({ expiresAt, status }),
          shown: invitationStatusAt({ expiresAt, status }, NOW),
        })),
      ),
    );

    const ids = rows.map(({ id }) => id);

    const idsShown = (...shown: string[]) =>
      rows
        .filter((row) => shown.includes(row.shown))
        .map(({ id }) => id)
        .toSorted();

    assert.deepEqual(await matching(ids, openAt(NOW)), idsShown("open"));
    assert.deepEqual(await matching(ids, AWAITING_ANSWER), idsShown("open", "expired"));
  });

  test("closing touches only rows awaiting an answer, expired ones included", async () => {
    const answered = await Promise.all(
      ANSWERED.map(async (status) => await insert({ expiresAt: FUTURE, status })),
    );

    const lapsed = await insert({ expiresAt: PAST, status: "pending" });

    const closed = await db.transaction(
      async (tx) => await closeInvitations(tx, { ids: [...answered, lapsed] }, "revoked"),
    );

    assert.deepEqual(closed, [lapsed]);
    assert.deepEqual(
      await Promise.all(answered.map(storedOf)),
      ANSWERED,
      "an answered one stays as it ended",
    );
    assert.equal(await storedOf(lapsed), "revoked");
    assert.deepEqual(
      await db.transaction(async (tx) => await closeInvitations(tx, { ids: [] }, "revoked")),
      [],
    );
  });

  test("an address closes case-insensitively, in its own workspace only", async () => {
    const email = `${randomUUID()}@example.com`;
    const mine = await insert({ email: email.toUpperCase(), expiresAt: FUTURE, status: "pending" });
    const theirs = await insert({ email, expiresAt: FUTURE, status: "pending" }, elsewhere);

    const closed = await db.transaction(
      async (tx) =>
        await closeInvitations(tx, { email, workspaceId: workspace.workspaceId }, "declined"),
    );

    assert.deepEqual(closed, [mine]);
    assert.equal(await storedOf(mine), "declined");
    assert.equal(await storedOf(theirs), "pending");
  });

  test("the table refuses a status it never stores, and an invitation to own the workspace", async () => {
    const id = await insert({ expiresAt: FUTURE, status: "pending" });
    await assert.rejects(
      db
        .update(invitations)
        .set({ status: sql`'expired'` })
        .where(eq(invitations.id, id)),
      violatesCheck(checkNameOf(invitations, "status")),
    );
    await assert.rejects(
      db
        .update(invitations)
        .set({ role: sql`'owner'` })
        .where(eq(invitations.id, id)),
      violatesCheck(checkNameOf(invitations, "roles")),
    );
    assert.equal(await storedOf(id), "pending");
  });
});
