import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { InvitedRole } from "@repo/contract/invitation/invitation-schema";
import type { MemberRole, WorkspaceMembers } from "@repo/contract/member/member-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitations, members, users, workspaces } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { connectDataSource } from "../data-source/data-sources.ts";
import { listRecords } from "../record/records.ts";
import { heldViewSql, holdReads } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import { sourceConnection, sourceDatabaseUrl } from "../testing/source-database.ts";
import { timed, until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  createTestWorkspace,
  testKeyPrincipal,
  testKeyWorkspace,
} from "../testing/workspace.fixture.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import type { Roster } from "./member-rules.ts";
import { actionsOn, credentialRefusals } from "./member-rules.ts";
import {
  deleteWorkspace,
  getInvitation,
  listMembers,
  listPendingInvitations,
  listWorkspaces,
} from "./members.ts";

interface Person {
  email: string;
  memberId: string;
  name: string;
  userId: string;
}

const DAY = 86_400_000;

const inviterEmailOf = async (viewer: { email: string; id: string }, invitationId: string) => {
  const details = await getInvitation(viewer, invitationId);

  return details.inviterEmail;
};

const keyLacks = (label: "Admin" | "Write") =>
  `This key doesn't have the ${label} scope (${label.toLowerCase()}). Create a key with it.`;

const memberActionsOf = (view: WorkspaceMembers, userId: string) => {
  const member = view.members.find((row) => row.userId === userId);
  assert.ok(member, userId);

  return { changeRole: member.changeRole, remove: member.remove };
};

describe("member reads", { skip: dbSuiteSkip }, () => {
  let owner: TestWorkspace;
  let admin: Person;
  let plain: Person;
  let other: TestWorkspace;
  const extraUsers: string[] = [];
  const extraWorkspaces: string[] = [];

  const join = async (name: string, role: MemberRole, email?: string) => {
    const userId = randomUUID();
    const address = email ?? `${userId}@example.com`;
    await db.insert(users).values({ email: address, id: userId, name });
    extraUsers.push(userId);
    const memberId = randomUUID();
    await db.insert(members).values({
      createdAt: new Date(),
      id: memberId,
      role,
      userId,
      workspaceId: owner.workspaceId,
    });

    return { email: address, memberId, name, userId };
  };

  const contextOf = (person: { userId: string; name?: string }, role: MemberRole) =>
    sessionWorkspace(
      { id: person.userId, name: person.name ?? "Someone" },
      owner.workspaceId,
      role,
    );

  const invite = async (values: {
    email: string;
    expiresInMs: number;
    role: InvitedRole;
    status: (typeof invitations.$inferSelect)["status"];
  }) => {
    const id = randomUUID();
    await db.insert(invitations).values({
      createdAt: new Date(),
      email: values.email,
      expiresAt: new Date(Date.now() + values.expiresInMs),
      id,
      inviterId: owner.userId,
      role: values.role,
      status: values.status,
      workspaceId: owner.workspaceId,
    });

    return id;
  };

  before(async () => {
    owner = await createTestWorkspace("Olive Owner");
    other = await createTestWorkspace("Ozzie Outsider");
    admin = await join("Ada Admin", "admin");
    plain = await join("Max Member", "member");
  });

  after(async () => {
    if (extraWorkspaces.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, extraWorkspaces));
    }

    if (extraUsers.length > 0) {
      await db.delete(users).where(inArray(users.id, extraUsers));
    }

    await owner.remove();
    await other.remove();
  });

  test("members are listed strongest role first, each with what the rules allow the viewer", async () => {
    const coOwner = await join("Bea Both", "owner");

    try {
      const view = await listMembers(contextOf(admin, "admin"));
      assert.equal(view.viewerRole, "admin");
      assert.deepEqual(view.leave, { allowed: true });
      assert.deepEqual(
        view.members.map((row) => [row.name, row.role, row.isYou]),
        [
          ["Bea Both", "owner", false],
          ["Olive Owner", "owner", false],
          ["Ada Admin", "admin", true],
          ["Max Member", "member", false],
        ],
      );
      const roster: Roster = { owners: 2, viewer: { role: "admin", userId: admin.userId } };
      const refused = credentialRefusals(contextOf(admin, "admin"));

      for (const row of view.members) {
        assert.deepEqual(
          { changeRole: row.changeRole, remove: row.remove },
          actionsOn(roster, row, refused),
          row.name,
        );
      }

      const olive = view.members.find((row) => row.userId === owner.userId);
      assert.ok(olive && !Number.isNaN(Date.parse(olive.joinedAt)));

      const asOwner = await listMembers(
        contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
      );

      assert.deepEqual(asOwner.leave, { allowed: true }, "another owner remains");
    } finally {
      await db.delete(members).where(eq(members.id, coOwner.memberId));
    }

    const lastOwner = await listMembers(
      contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
    );

    assert.equal(lastOwner.leave.allowed, false);
  });

  test("through a narrower key, the read refuses what the router would: the key's scope is named", async () => {
    const keyOf = (scope: "admin" | "read" | "write") =>
      testKeyWorkspace({ userId: admin.userId, workspaceId: owner.workspaceId }, scope, "admin");

    const read = await listMembers(keyOf("read"));
    assert.deepEqual(read.leave, { allowed: false, reason: keyLacks("Write") });
    assert.deepEqual(memberActionsOf(read, plain.userId), {
      changeRole: { allowed: false, reason: keyLacks("Admin") },
      remove: { allowed: false, reason: keyLacks("Admin") },
    });

    const write = await listMembers(keyOf("write"));
    assert.deepEqual(write.leave, { allowed: true });
    assert.deepEqual(memberActionsOf(write, plain.userId).remove, {
      allowed: false,
      reason: keyLacks("Admin"),
    });

    const asAdmin = await listMembers(contextOf(admin, "admin"));
    const full = await listMembers(keyOf("admin"));
    assert.deepEqual(memberActionsOf(full, plain.userId), memberActionsOf(asAdmin, plain.userId));
    assert.deepEqual(memberActionsOf(full, plain.userId).remove, { allowed: true });
  });

  test("a person's workspaces are listed by name, with the slugs their pages are at", async () => {
    const extra = randomUUID();
    extraWorkspaces.push(extra);
    await db.insert(workspaces).values({
      createdAt: new Date(),
      id: extra,
      name: "Aardvark Labs",
      slug: `test-${extra}`,
    });
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "admin",
      userId: plain.userId,
      workspaceId: extra,
    });
    const { workspaces: listed } = await listWorkspaces(plain.userId);
    assert.deepEqual(
      listed.map((row) => [row.name, row.role, row.slug]),
      [
        ["Aardvark Labs", "admin", `test-${extra}`],
        ["Olive Owner's workspace", "member", owner.slug],
      ],
    );
  });

  test("pending invitations include expired ones; a key reads members as its creator", async () => {
    const live = await invite({
      email: "new@x.io",
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });

    const stale = await invite({
      email: "old@x.io",
      expiresInMs: -DAY,
      role: "admin",
      status: "pending",
    });

    await invite({ email: "done@x.io", expiresInMs: DAY, role: "member", status: "accepted" });
    await invite({ email: "gone@x.io", expiresInMs: DAY, role: "member", status: "revoked" });

    const { invitations: pending } = await listPendingInvitations(contextOf(admin, "admin"));
    const byId = new Map(pending.map((row) => [row.id, row]));
    assert.deepEqual(
      [...byId.keys()].toSorted(),
      [live, stale].toSorted(),
      "accepted and revoked ones aren't pending",
    );
    assert.deepEqual(
      [byId.get(live)?.status, byId.get(live)?.role, byId.get(live)?.inviterName],
      ["open", "member", "Olive Owner"],
    );
    assert.deepEqual([byId.get(stale)?.status, byId.get(stale)?.role], ["expired", "admin"]);

    const reader = routerClientFor(testKeyPrincipal(owner, "write"));
    const listed = await reader.members.list({ workspace: owner.slug });
    assert.equal(listed.members.find((row) => row.isYou)?.userId, owner.userId);
  });

  test("an invitation link shows its status, whom it is for and a masked address", async () => {
    await db.update(users).set({ emailVerified: true }).where(eq(users.id, owner.userId));
    const outsider = { email: "Invitee@Example.COM", id: other.userId };

    const pending = await invite({
      email: "invitee@example.com",
      expiresInMs: DAY,
      role: "admin",
      status: "pending",
    });

    const details = await getInvitation(outsider, pending);
    assert.deepEqual(details, {
      alreadyMember: false,
      expiresAt: details.expiresAt,
      forYou: true,
      id: pending,
      invitedEmailHint: "i•••@example.com",
      inviterEmail: `${owner.userId}@example.com`,
      inviterName: "Olive Owner",
      role: "admin",
      status: "open",
      workspaceName: "Olive Owner's workspace",
      workspaceSlug: null,
    });
    const asSomeoneElse = await getInvitation({ email: admin.email, id: admin.userId }, pending);
    assert.deepEqual(
      [
        asSomeoneElse.forYou,
        asSomeoneElse.alreadyMember,
        asSomeoneElse.workspaceSlug,
        asSomeoneElse.inviterEmail,
      ],
      [false, true, owner.slug, null],
    );

    await assert.rejects(getInvitation(outsider, randomUUID()), hasCode("NOT_FOUND"));
  });

  test("only the recipient of an open invitation sees its inviter's address, once verified", async () => {
    const recipient = { email: "recipient@example.com", id: other.userId };

    const pending = await invite({
      email: recipient.email,
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });

    const accepted = await invite({
      email: recipient.email,
      expiresInMs: DAY,
      role: "member",
      status: "accepted",
    });

    const address = `${owner.userId}@example.com`;

    await db.update(users).set({ emailVerified: true }).where(eq(users.id, owner.userId));
    assert.equal(await inviterEmailOf(recipient, pending), address);
    const stranger = { email: `${randomUUID()}@example.com`, id: randomUUID() };
    assert.equal(await inviterEmailOf(stranger, pending), null);
    assert.equal(await inviterEmailOf(recipient, accepted), null);

    await db.update(users).set({ emailVerified: false }).where(eq(users.id, owner.userId));
    assert.equal(await inviterEmailOf(recipient, pending), null);
  });

  test("the invitation procedure needs only a session, not this workspace", async () => {
    const id = await invite({
      email: `${other.userId}@example.com`,
      expiresInMs: DAY,
      role: "member",
      status: "pending",
    });

    const session = fakeSession({ name: "Ozzie Outsider", userId: other.userId });
    const client = routerClientFor({ kind: "user", session });
    const details = await client.invitations.get({ invitationId: id });
    assert.deepEqual([details.forYou, details.workspaceName], [true, "Olive Owner's workspace"]);
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.invitations.get({ invitationId: id }), hasCode("UNAUTHORIZED"));
  });
});

describe("deleting a workspace", { skip: dbSuiteSkip }, () => {
  const customer = postgres(sourceDatabaseUrl(), { max: 1, onnotice: () => {} });
  const hex = randomBytes(4).toString("hex");
  const schema = `crm_rel_${hex}`;
  const S = `"${schema}"`;
  const role = `de_rel_${hex}`;

  const sessionsOf = async (name: string) => {
    const [row] = await customer.unsafe(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = $1",
      [name],
    );

    return Number(row?.n);
  };

  before(async () => {
    await customer.unsafe(
      `CREATE SCHEMA "${schema}";
       CREATE TABLE "${schema}".things (id int PRIMARY KEY, name text);
       INSERT INTO "${schema}".things VALUES (1, 'one');
       ${heldViewSql(S, "things")}
       CREATE ROLE ${role} LOGIN PASSWORD 'release-pass';
       GRANT USAGE ON SCHEMA "${schema}" TO ${role};
       GRANT SELECT ON "${schema}".things, "${schema}".held_things TO ${role};`,
    );
  });

  after(async () => {
    await customer.unsafe(
      `DROP SCHEMA IF EXISTS "${schema}" CASCADE; DROP ROLE IF EXISTS ${role};`,
    );
    await customer.end();
  });

  test("releases each source: a connected one's pool is ended", async () => {
    const doomed = await createTestWorkspace("Doomed");

    try {
      const connected = sourceConnection(schema);
      await connectDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      const page = await listRecords(doomed.workspace, { object: "things" });
      assert.equal(page.records.length, 1);
      assert.ok((await sessionsOf(role)) > 0, "the source's pool is open");

      assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
        deleted: true,
      });
      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });

  test("answers while a read of a connected source is held, which then runs to its end", async () => {
    const doomed = await createTestWorkspace("Doomed");

    try {
      const connected = sourceConnection(schema);
      await connectDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      const hold = await holdReads(customer, S);

      try {
        const reading = timed(listRecords(doomed.workspace, { object: "held_things" }));
        await until(hold.waiting, "the read is waiting on the lock");
        await deleteWorkspace(doomed.workspace, "Doomed's workspace");
        assert.equal(await hold.waiting(), true, "the delete didn't wait for the read");
        await hold.release();
        const { error } = await reading;
        assert.equal(error, null);
      } finally {
        await hold.release();
      }

      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });
});

after(async () => {
  await closeTestPools();
});
