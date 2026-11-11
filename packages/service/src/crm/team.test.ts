// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { MemberRole, WorkspaceMembers } from "@repo/contract/workspace/workspace-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { heldViewSql, holdReads } from "../testing/connected-source";
import { customerConnection, customerDatabaseUrl } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { timed, until } from "../testing/timing";
import {
  closeTestPools,
  createTestWorkspace,
  testKeyPrincipal,
  testKeyWorkspace,
} from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { sessionWorkspace } from "../workspace/workspace-context";
import { createDataSource } from "./data-sources";
import { listRecords } from "./records";
import type { Team } from "./team-rules";
import { actionsOn, credentialRefusals } from "./team-rules";
import {
  deleteWorkspace,
  getInvitation,
  listMembers,
  listPendingInvitations,
  listWorkspaces,
} from "./team";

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

const seatOf = (view: WorkspaceMembers, userId: string) => {
  const seat = view.members.find((row) => row.userId === userId);
  assert.ok(seat, userId);
  return { changeRole: seat.changeRole, remove: seat.remove };
};

describe("team reads", { skip: dbSuiteSkip }, () => {
  let owner: TestWorkspace;
  let admin: Person;
  let plain: Person;
  let other: TestWorkspace;
  const extraUsers: string[] = [];
  const extraOrganizations: string[] = [];

  /** A user who joins the owner's workspace with `role` (stored as given, lists included). */
  const join = async (name: string, role: string, email?: string): Promise<Person> => {
    const userId = randomUUID();
    const address = email ?? `${userId}@example.com`;
    await db.insert(user).values({ email: address, id: userId, name });
    extraUsers.push(userId);
    const memberId = randomUUID();
    await db.insert(member).values({
      createdAt: new Date(),
      id: memberId,
      organizationId: owner.organizationId,
      role,
      userId,
    });
    return { email: address, memberId, name, userId };
  };

  const contextOf = (
    person: { userId: string; name?: string },
    role: MemberRole,
  ): WorkspaceContext =>
    sessionWorkspace(
      { id: person.userId, name: person.name ?? "Someone" },
      owner.organizationId,
      role,
    );

  const invite = async (values: {
    email: string;
    expiresInMs: number;
    role: string;
    status: (typeof invitation.$inferSelect)["status"];
  }) => {
    const id = randomUUID();
    await db.insert(invitation).values({
      createdAt: new Date(),
      email: values.email,
      expiresAt: new Date(Date.now() + values.expiresInMs),
      id,
      inviterId: owner.userId,
      organizationId: owner.organizationId,
      role: values.role,
      status: values.status,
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
    if (extraOrganizations.length > 0) {
      await db.delete(organization).where(inArray(organization.id, extraOrganizations));
    }
    if (extraUsers.length > 0) {
      await db.delete(user).where(inArray(user.id, extraUsers));
    }
    await owner.remove();
    await other.remove();
  });

  test("members are listed strongest role first, a role list read as its strongest, each with what the rules allow the viewer", async () => {
    const coOwner = await join("Bea Both", "member,owner");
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
      const team: Team = { owners: 2, viewer: { role: "admin", userId: admin.userId } };
      const refused = credentialRefusals(contextOf(admin, "admin"));
      for (const row of view.members) {
        assert.deepEqual(
          { changeRole: row.changeRole, remove: row.remove },
          actionsOn(team, row, refused),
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
      await db.delete(member).where(eq(member.id, coOwner.memberId));
    }
    const lastOwner = await listMembers(
      contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
    );
    assert.equal(lastOwner.leave.allowed, false);
  });

  test("through a narrower key, the read refuses what the router would: the key's scope is named", async () => {
    const keyOf = (scope: "admin" | "read" | "write") =>
      testKeyWorkspace(
        { organizationId: owner.organizationId, userId: admin.userId },
        scope,
        "admin",
      );
    const read = await listMembers(keyOf("read"));
    assert.deepEqual(read.leave, { allowed: false, reason: keyLacks("Write") });
    assert.deepEqual(seatOf(read, plain.userId), {
      changeRole: { allowed: false, reason: keyLacks("Admin") },
      remove: { allowed: false, reason: keyLacks("Admin") },
    });

    const write = await listMembers(keyOf("write"));
    assert.deepEqual(write.leave, { allowed: true });
    assert.deepEqual(seatOf(write, plain.userId).remove, {
      allowed: false,
      reason: keyLacks("Admin"),
    });

    const asAdmin = await listMembers(contextOf(admin, "admin"));
    const full = await listMembers(keyOf("admin"));
    assert.deepEqual(seatOf(full, plain.userId), seatOf(asAdmin, plain.userId));
    assert.deepEqual(seatOf(full, plain.userId).remove, { allowed: true });
  });

  test("a person's workspaces are listed by name, with the slugs their pages are at", async () => {
    const extra = randomUUID();
    extraOrganizations.push(extra);
    await db.insert(organization).values({
      createdAt: new Date(),
      id: extra,
      name: "Aardvark Labs",
      slug: `test-${extra}`,
    });
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: extra,
      role: "admin,member",
      userId: plain.userId,
    });
    const { workspaces } = await listWorkspaces(plain.userId);
    assert.deepEqual(
      workspaces.map((row) => [row.name, row.role, row.slug]),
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
    await invite({ email: "gone@x.io", expiresInMs: DAY, role: "member", status: "canceled" });

    const { invitations } = await listPendingInvitations(contextOf(admin, "admin"));
    const byId = new Map(invitations.map((row) => [row.id, row]));
    assert.deepEqual(
      [...byId.keys()].toSorted(),
      [live, stale].toSorted(),
      "accepted and canceled ones aren't pending",
    );
    assert.deepEqual(
      [byId.get(live)?.status, byId.get(live)?.role, byId.get(live)?.inviterName],
      ["open", "member", "Olive Owner"],
    );
    assert.deepEqual([byId.get(stale)?.status, byId.get(stale)?.role], ["expired", "admin"]);

    // Members are what every member sees; through a key, the viewer is the key's creator.
    const reader = routerClientFor(testKeyPrincipal(owner, "write"));
    const team = await reader.workspace.members({ workspace: owner.slug });
    assert.equal(team.members.find((row) => row.isYou)?.userId, owner.userId);
  });

  test("an invitation link shows its status, whom it is for and a masked address", async () => {
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.userId));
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

    await db.update(user).set({ emailVerified: true }).where(eq(user.id, owner.userId));
    assert.equal(await inviterEmailOf(recipient, pending), address);
    // Someone else holding the link, signed in to any account, doesn't.
    const stranger = { email: `${randomUUID()}@example.com`, id: randomUUID() };
    assert.equal(await inviterEmailOf(stranger, pending), null);
    // Nor does the recipient once the invitation was answered.
    assert.equal(await inviterEmailOf(recipient, accepted), null);

    // An unverified address could be anyone's: nobody sees it.
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, owner.userId));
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
    const client = routerClientFor({ kind: "session", session });
    const details = await client.workspace.invitation({ id });
    assert.deepEqual([details.forYou, details.workspaceName], [true, "Olive Owner's workspace"]);
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.workspace.invitation({ id }), hasCode("UNAUTHORIZED"));
  });
});

describe("deleting a workspace", { skip: dbSuiteSkip }, () => {
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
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
      const connected = customerConnection(schema);
      await createDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      const page = await listRecords(doomed.workspace, { object: "things" });
      assert.equal(page.rows.length, 1);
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
      const connected = customerConnection(schema);
      await createDataSource(doomed.workspace, {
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

after(() => closeTestPools());
