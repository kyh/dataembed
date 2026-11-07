// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { invitation, member, organization, user } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/postgres/pool-cache";
import { customerConnection, customerDatabaseUrl } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { until } from "../testing/timing";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { createDataSource } from "./data-sources";
import { importTables } from "./import";
import { listRecords } from "./records";
import {
  deleteWorkspace,
  getInvitation,
  listMembers,
  listPendingInvitations,
  listWorkspaces,
} from "./team";

/**
 * The team page's reads: members with what the viewer may do to each (what the team procedures
 * allow), pending invitations for admins only, the caller's workspaces, and an invitation as its
 * link shows it to whoever opens it.
 */
interface Person {
  email: string;
  memberId: string;
  name: string;
  userId: string;
}

const DAY = 86_400_000;

/** The inviter's address as an invitation's link shows it to `viewer`. */
const inviterEmailOf = async (viewer: { email: string; id: string }, invitationId: string) => {
  const details = await getInvitation(viewer, invitationId);
  return details.inviterEmail;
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
    createWorkspaceContext({
      actor: { id: person.userId, name: person.name ?? "Someone", type: "user" },
      organizationId: owner.organizationId,
      role,
      userId: person.userId,
    });

  const invite = async (values: {
    email: string;
    expiresInMs: number;
    role: string;
    status: string;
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

  test("an admin may manage members but not the owner", async () => {
    const view = await listMembers(contextOf(admin, "admin"));
    assert.equal(view.viewerRole, "admin");
    assert.deepEqual(view.assignableRoles, ["admin", "member"]);
    assert.equal(view.canInvite, true);
    assert.equal(view.canLeave, true);
    assert.deepEqual(
      view.members.map((row) => [row.name, row.role, row.isYou, row.canManage]),
      [
        ["Olive Owner", "owner", false, false],
        ["Ada Admin", "admin", true, false],
        ["Max Member", "member", false, true],
      ],
    );
    const [first] = view.members;
    assert.equal(first?.userId, owner.userId);
    assert.ok(first && !Number.isNaN(Date.parse(first.joinedAt)));
  });

  test("the last owner can't be demoted, removed or leave; a member manages nobody", async () => {
    const asOwner = await listMembers(
      contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
    );
    assert.equal(asOwner.viewerRole, "owner");
    assert.deepEqual(asOwner.assignableRoles, ["owner", "admin", "member"]);
    assert.equal(asOwner.canLeave, false);
    const self = asOwner.members.find((row) => row.isYou);
    assert.equal(self?.canManage, false);
    assert.ok(asOwner.members.filter((row) => !row.isYou).every((row) => row.canManage));

    const asMember = await listMembers(contextOf(plain, "member"));
    assert.equal(asMember.canInvite, false);
    assert.equal(asMember.canLeave, true);
    assert.deepEqual(asMember.assignableRoles, []);
    assert.ok(asMember.members.every((row) => !row.canManage));
  });

  test("a role list reads as its strongest role; a second owner can be managed by an owner", async () => {
    const coOwner = await join("Bea Both", "member,owner");
    try {
      const asOwner = await listMembers(
        contextOf({ name: "Olive Owner", userId: owner.userId }, "owner"),
      );
      assert.equal(asOwner.canLeave, true, "another owner remains");
      const both = asOwner.members.find((row) => row.userId === coOwner.userId);
      assert.deepEqual([both?.role, both?.canManage], ["owner", true]);
      assert.deepEqual(
        asOwner.members.map((row) => row.name),
        ["Bea Both", "Olive Owner", "Ada Admin", "Max Member"],
      );
      const asAdmin = await listMembers(contextOf(admin, "admin"));
      assert.ok(
        asAdmin.members.filter((row) => row.role === "owner").every((row) => !row.canManage),
      );
    } finally {
      await db.delete(member).where(eq(member.id, coOwner.memberId));
    }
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

  test("pending invitations are for admins only, expired ones included", async () => {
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
      [byId.get(live)?.expired, byId.get(live)?.role, byId.get(live)?.inviterName],
      [false, "member", "Olive Owner"],
    );
    assert.deepEqual([byId.get(stale)?.expired, byId.get(stale)?.role], [true, "admin"]);

    // Through the API: an owner or admin holding team:manage; members never.
    const keyOf = (creator: { userId: string }, creatorRole: MemberRole, scopes: Scope[]) =>
      routerClientFor({
        key: {
          creatorId: creator.userId,
          creatorRole,
          expiresAt: null,
          id: randomUUID(),
          name: "Script",
          organizationId: owner.organizationId,
          scopes,
        },
        kind: "api_key",
      });
    await assert.rejects(
      keyOf(plain, "member", ["team:manage"]).workspace.invitations({}),
      hasCode("FORBIDDEN"),
    );
    const reader = keyOf(owner, "owner", ["records:read", "schema:read"]);
    await assert.rejects(reader.workspace.invitations({}), hasCode("FORBIDDEN"));
    const viaKey = await keyOf(owner, "owner", ["team:manage"]).workspace.invitations({});
    assert.deepEqual(viaKey.invitations.map((row) => row.id).toSorted(), [live, stale].toSorted());
    // Members are what every member sees; the viewer is the key's creator.
    const team = await reader.workspace.members({});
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
      status: "pending",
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

    const statusOf = async (status: string, expiresInMs: number) => {
      const id = await invite({
        email: "invitee@example.com",
        expiresInMs,
        role: "member",
        status,
      });
      const shown = await getInvitation(outsider, id);
      return shown.status;
    };
    assert.equal(await statusOf("pending", -DAY), "expired");
    assert.equal(await statusOf("accepted", DAY), "accepted");
    assert.equal(await statusOf("canceled", DAY), "canceled");
    assert.equal(await statusOf("rejected", -DAY), "rejected");

    await assert.rejects(getInvitation(outsider, randomUUID()), hasCode("NOT_FOUND"));
  });

  test("only the recipient of a pending invitation sees its inviter's address, once verified", async () => {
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
    // A header naming another workspace doesn't matter here.
    const client = routerClientFor(
      { kind: "session", session },
      new Headers({ "x-dataembed-workspace": randomUUID() }),
    );
    const details = await client.workspace.invitation({ id });
    assert.deepEqual([details.forYou, details.workspaceName], [true, "Olive Owner's workspace"]);
    const anonymous = routerClientFor({ kind: "anonymous" });
    await assert.rejects(anonymous.workspace.invitation({ id }), hasCode("UNAUTHORIZED"));
  });
});

/** Whether our database has a schema of this name. */
const schemaExists = async (name: string) => {
  const [row] = await getManagedPool().unsafe("SELECT to_regnamespace($1)::text AS oid", [name]);
  return row?.oid !== null && row?.oid !== undefined;
};

describe("deleting a workspace", { skip: dbSuiteSkip }, () => {
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  const hex = randomBytes(4).toString("hex");
  const schema = `crm_rel_${hex}`;
  /** The role the connected source logs in as, so its sessions can be counted apart. */
  const role = `de_rel_${hex}`;

  const sessionsOf = async (name: string) => {
    const [row] = await customer.unsafe(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = $1",
      [name],
    );
    return Number(row?.n);
  };

  /** Whether a read of the source's slow view is running. */
  const sleeping = async () => {
    const rows = await customer.unsafe(
      "SELECT 1 FROM pg_stat_activity WHERE usename = $1 AND wait_event = 'PgSleep'",
      [role],
    );
    return rows.length > 0;
  };

  before(async () => {
    await customer.unsafe(
      `CREATE SCHEMA "${schema}";
       CREATE TABLE "${schema}".things (id int PRIMARY KEY, name text);
       INSERT INTO "${schema}".things VALUES (1, 'one');
       CREATE VIEW "${schema}".slow_things AS
         SELECT things.id, things.name FROM "${schema}".things CROSS JOIN pg_sleep(3) AS slept;
       CREATE ROLE ${role} LOGIN PASSWORD 'release-pass';
       GRANT USAGE ON SCHEMA "${schema}" TO ${role};
       GRANT SELECT ON "${schema}".things, "${schema}".slow_things TO ${role};`,
    );
  });

  after(async () => {
    await customer.unsafe(
      `DROP SCHEMA IF EXISTS "${schema}" CASCADE; DROP ROLE IF EXISTS ${role};`,
    );
    await customer.end();
  });

  test("releases each source: the workspace database's schema is dropped, a connected one's pool ended", async () => {
    const doomed = await createTestWorkspace("Doomed");
    try {
      await bootstrapTestWorkspace(doomed.organizationId);
      const managed = managedSchemaName(doomed.organizationId);
      const connected = customerConnection(schema);
      const { dataSource } = await createDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      await importTables(doomed.workspace, {
        dataSource: dataSource.id,
        tables: [{ schema, table: "things" }],
      });
      const page = await listRecords(doomed.workspace, { object: "things" });
      assert.equal(page.rows.length, 1);
      assert.ok((await sessionsOf(role)) > 0, "the source's pool is open");
      assert.equal(await schemaExists(managed), true);

      assert.deepEqual(await deleteWorkspace(doomed.workspace, "Doomed's workspace"), {
        deleted: true,
      });
      assert.equal(await schemaExists(managed), false);
      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });

  test("answers while a slow read of a connected source runs to its end", async () => {
    const doomed = await createTestWorkspace("Doomed");
    try {
      await bootstrapTestWorkspace(doomed.organizationId);
      const connected = customerConnection(schema);
      const { dataSource } = await createDataSource(doomed.workspace, {
        ...connected,
        accessMode: "read_only",
        connection: { ...connected.connection, password: "release-pass", username: role },
        name: "Read-only",
      });
      await importTables(doomed.workspace, {
        dataSource: dataSource.id,
        tables: [{ schema, table: "slow_things" }],
      });
      const reading = listRecords(doomed.workspace, { object: "slow_things" });
      await until(sleeping, "the slow read is running");
      await deleteWorkspace(doomed.workspace, "Doomed's workspace");
      assert.equal(await schemaExists(managedSchemaName(doomed.organizationId)), false);
      assert.equal(await sleeping(), true, "the delete didn't wait for the read");
      await reading;
      await until(async () => (await sessionsOf(role)) === 0, "the source's sessions end", 2000);
    } finally {
      await doomed.remove();
    }
  });
});

after(() => closeTestPools());
